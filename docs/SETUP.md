# One-time setup and deployment

Everything runs in a Google Cloud project owned by the avantclimbing.com Google Workspace, so it
belongs to the business, not to one person. Expect about 30 minutes the first time.

## 1. Google Cloud project

1. Sign in to <https://console.cloud.google.com> with an @avantclimbing.com admin account.
2. Create a project, for example `avant-ops`, under the avantclimbing.com organization, and attach billing.
   At this traffic level, Cloud Run usually stays inside the free tier.
3. Install the gcloud CLI and run:

```bash
gcloud config set project avant-ops
gcloud services enable sheets.googleapis.com run.googleapis.com iap.googleapis.com \
  cloudbuild.googleapis.com artifactregistry.googleapis.com
```

## 2. Service account (the app's own identity)

```bash
gcloud iam service-accounts create avant-ops-app --display-name "Avant Ops app"
```

Then **share the Avant Ops Database sheet (and, until the import is done, the old Product MASTER and
PO Tracker sheets) with** `avant-ops-app@avant-ops.iam.gserviceaccount.com` as **Editor** (Share button in each sheet, the same
way you'd share with a person). The app can reach only sheets shared with it. No key file is created
or needed.

## 3. Deploy to Cloud Run behind Identity-Aware Proxy

```bash
gcloud run deploy avant-ops --source . --region us-west1 \
  --service-account avant-ops-app@avant-ops.iam.gserviceaccount.com \
  --no-allow-unauthenticated --iap \
  --set-env-vars AVANT_OPS_DB_SHEET_ID=...,PRODUCT_MASTER_SHEET_ID=...,PO_TRACKER_SHEET_ID=...,INVENTORY_SNAPSHOT_SHEET_ID=...,ALLOWED_EMAIL_DOMAIN=avantclimbing.com

# Let IAP call the service (PROJECT_NUMBER is shown by: gcloud projects describe avant-ops)
gcloud run services add-iam-policy-binding avant-ops --region us-west1 \
  --member serviceAccount:service-PROJECT_NUMBER@gcp-sa-iap.iam.gserviceaccount.com \
  --role roles/run.invoker
```

If the `--iap` flag fails on a brand-new project, turn IAP on once from the Cloud Run service's
Security tab in the console, then rerun the deploy.

## 4. Give people access

```bash
# One person
gcloud iap web add-iam-policy-binding --resource-type=cloud-run --service=avant-ops --region=us-west1 \
  --member=user:brent@avantclimbing.com --role=roles/iap.httpsResourceAccessor

# Or everyone in the company Workspace
gcloud iap web add-iam-policy-binding --resource-type=cloud-run --service=avant-ops --region=us-west1 \
  --member=domain:avantclimbing.com --role=roles/iap.httpsResourceAccessor
```

To remove someone, run the same command with `remove-iam-policy-binding`.

## 5. Updating

Merging to `main` deploys automatically through the Cloud Build trigger (about 3–5 minutes). With
`cloudbuild.yaml` (§8) the same build also updates the scheduled-jobs image.

Reference: [Configure IAP for Cloud Run](https://docs.cloud.google.com/run/docs/securing/identity-aware-proxy-cloud-run).

## 6. Shopify (nightly sync, reports, COGS push)

The app uses the same Shopify Admin API token the old Apps Scripts use. It needs these scopes:
`read_products`, `read_inventory`, `write_inventory` (COGS push), `read_locations`, `read_orders`,
`read_all_orders` (90 days of sales) and `read_customers` (the wholesale tag).

1. Copy the token: open the **Shopify Daily Automations** Apps Script project → Project Settings →
   Script Properties → `SHOPIFY_ACCESS_TOKEN` → copy the value (starts with `shpat_`).
2. In [Cloud Shell](https://shell.cloud.google.com/?project=avant-ops), store it in Secret Manager.
   Paste the token when the command waits, press Enter, then Ctrl-D (so it never lands in your shell history):

```bash
gcloud services enable secretmanager.googleapis.com
gcloud secrets create shopify-admin-token --replication-policy=automatic --data-file=-
gcloud secrets add-iam-policy-binding shopify-admin-token \
  --member=serviceAccount:avant-ops-app@avant-ops.iam.gserviceaccount.com --role=roles/secretmanager.secretAccessor
gcloud run services update avant-ops --region us-west1 \
  --update-secrets SHOPIFY_ACCESS_TOKEN=shopify-admin-token:latest
```

The store defaults to `avantclimbing.myshopify.com` (override with `SHOPIFY_STORE`). Location names and
the wholesale tag are on the Settings page under Shopify.

## 7. Email (daily and weekly reports)

The app sends through Gmail as a real Workspace mailbox (`MAIL_FROM`), like the old scripts sent as
their owner. It uses domain-wide delegation limited to sending mail; there's no key file.

1. Workspace admin console → Security → Access and data control → API controls → **Manage
   domain-wide delegation** → Add new:
   - Client ID: the number printed by
     `gcloud iam service-accounts describe avant-ops-app@avant-ops.iam.gserviceaccount.com --format='value(oauth2ClientId)'`
   - OAuth scope: `https://www.googleapis.com/auth/gmail.send`
2. In Cloud Shell (replace `SENDER` with the mailbox the reports should come from):

```bash
SA=avant-ops-app@avant-ops.iam.gserviceaccount.com
gcloud services enable iamcredentials.googleapis.com gmail.googleapis.com
# Lets the app sign its own delegation request (no key file).
gcloud iam service-accounts add-iam-policy-binding $SA --member=serviceAccount:$SA --role=roles/iam.serviceAccountTokenCreator
gcloud run services update avant-ops --region us-west1 \
  --update-env-vars MAIL_FROM=SENDER,SERVICE_ACCOUNT_EMAIL=$SA,APP_URL=https://avant-ops-1099317411441.us-west1.run.app
```

Recipients are on the Settings page under Automated reports. Test from the Jobs page: run the daily
report with "Also send the email" ticked.

## 8. Scheduled jobs (replace the Apps Script triggers)

The jobs run as a Cloud Run **job** (`avant-ops-jobs`, same image as the app, command `node jobs.cjs <job>`)
started by Cloud Scheduler. Jobs don't go through IAP, so no extra sign-in setup is needed.

```bash
REGION=us-west1; PROJECT=avant-ops
SA=avant-ops-app@avant-ops.iam.gserviceaccount.com
gcloud services enable cloudscheduler.googleapis.com
IMAGE=$(gcloud run services describe avant-ops --region $REGION --format='value(spec.template.spec.containers[0].image)')
ENV=$(gcloud run services describe avant-ops --region $REGION --format=json | python3 -c "import json,sys; e=json.load(sys.stdin)['spec']['template']['spec']['containers'][0].get('env',[]); print(','.join(f\"{x['name']}={x['value']}\" for x in e if 'value' in x))")

gcloud run jobs create avant-ops-jobs --region $REGION --image $IMAGE \
  --command node --args jobs.cjs,morning --service-account $SA \
  --set-env-vars "$ENV" --set-secrets SHOPIFY_ACCESS_TOKEN=shopify-admin-token:latest \
  --task-timeout 30m --max-retries 1

# The scheduler's own identity, allowed only to start this job.
gcloud iam service-accounts create avant-ops-scheduler --display-name "Avant Ops scheduler"
SCHED=avant-ops-scheduler@$PROJECT.iam.gserviceaccount.com
gcloud run jobs add-iam-policy-binding avant-ops-jobs --region $REGION --member serviceAccount:$SCHED --role roles/run.invoker

run() { # name, cron (Pacific time), job
  gcloud scheduler jobs create http "$1" --location $REGION --schedule "$2" --time-zone America/Los_Angeles \
    --uri "https://run.googleapis.com/v2/projects/$PROJECT/locations/$REGION/jobs/avant-ops-jobs:run" \
    --http-method POST --oauth-service-account-email $SCHED --headers Content-Type=application/json \
    --message-body "{\"overrides\":{\"containerOverrides\":[{\"args\":[\"jobs.cjs\",\"$3\"]}]}}"
}
run avant-ops-sync-inventory "0 1 * * *" sync-inventory
run avant-ops-daily-report   "0 4 * * *" daily-report
run avant-ops-weekly-report  "0 6 * * 1" weekly-report
```

Keep the job's image current: in Cloud Build → Triggers, edit the avant-ops trigger and set
Configuration to **Cloud Build configuration file**, location `cloudbuild.yaml` (in this repo). Each merge
then deploys the app and updates the job to the same image. If the trigger's service account can't
update jobs, grant it `roles/run.developer` and `roles/iam.serviceAccountUser` on the app's service account.

To try a job by hand: Cloud Run → Jobs → avant-ops-jobs → Execute (runs `morning`: sync, then the daily report),
or use "Run now" on the app's Jobs page.

**After the first good runs**, turn off the old triggers so emails don't arrive twice: Apps Script →
Shopify Daily Automations → Triggers → delete `sendDailySalesReportFromShopify`,
`sendWeeklyMarketingSalesReportFromShopify` and the time-based `syncInventoryToSheet`.
