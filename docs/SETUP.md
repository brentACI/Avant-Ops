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
gcloud run jobs add-iam-policy-binding avant-ops-jobs --region $REGION --member serviceAccount:$SCHED --role roles/run.developer  # run.invoker cannot pass the per-run job name (overrides)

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

## 9. Customer Service Desk (Gmail inbox, Shopify order changes, Claude)

The desk (`/cs`) reads the customer service mailbox, sends replies from it, and creates or changes
Shopify orders when someone approves a step. Triage (job `cs-triage`) uses Claude to turn new emails
into tickets with your playbook (`src/lib/cs/playbook.ts`).

1. **Gmail read access.** Workspace admin console → Security → API controls → Manage domain-wide
   delegation → edit the app's entry (from §7) and set the scopes to both, comma-separated:
   `https://www.googleapis.com/auth/gmail.send,https://www.googleapis.com/auth/gmail.modify`
2. **Which mailbox.** The desk reads `CS_MAILBOX`, or `MAIL_FROM` if that isn't set. Keep it on
   Brent's mailbox: support@ is forwarded there (Admin console → Gmail → Routing → recipient address
   map), orders@ lands there, and customers often write to brent@ directly. Triage scans the Support
   and Orders@ labels, the Primary inbox tab and spam; Claude skips anything that isn't customer service.
   **Reply from support@:** in that Gmail, Settings → Accounts → Send mail as → Add another email
   address → `support@avantclimbing.com` (leave "Treat as an alias" ticked),
   then click the link in the verification email (it arrives through the forward). Then set
   `CS_SEND_AS=support@avantclimbing.com` on the service and the job:
   ```
   gcloud run services update avant-ops --region us-west1 --update-env-vars CS_SEND_AS=support@avantclimbing.com
   gcloud run jobs update avant-ops-jobs --region us-west1 --update-env-vars CS_SEND_AS=support@avantclimbing.com
   ```
   Replies then go out From support@ but stay in the thread the desk read, so archive and mark read
   still work. Without the alias, Gmail quietly sends From the mailbox itself.
   `CS_FROM_NAME` sets the sender name (default "Avant Climbing").
3. **Shopify scopes.** The desk's order changes need `write_draft_orders`, `write_order_edits` and
   `write_orders` on the Shopify token, plus `read_products` for the product list. Add them to the
   app in Shopify (Settings → Apps → Develop apps → the app → Configuration), reinstall, and if the
   token changes, add a new version of the `shopify-admin-token` secret (§6).
4. **Claude.** Create an API key at console.anthropic.com (Settings → API keys). It's billed separately
   from a Claude.ai plan; expect a few cents per email. In Cloud Shell, paste the key when the command
   waits, press Enter, then Ctrl-D:

```bash
gcloud secrets create anthropic-api-key --replication-policy=automatic --data-file=-
gcloud secrets add-iam-policy-binding anthropic-api-key \
  --member=serviceAccount:avant-ops-app@avant-ops.iam.gserviceaccount.com --role=roles/secretmanager.secretAccessor
gcloud run services update avant-ops --region us-west1 --update-secrets ANTHROPIC_API_KEY=anthropic-api-key:latest
gcloud run jobs update avant-ops-jobs --region us-west1 --update-secrets ANTHROPIC_API_KEY=anthropic-api-key:latest
```

5. **Triage schedule**, every 5 minutes from 6 AM to 10 PM Pacific (was 15; to change an existing job: `gcloud scheduler jobs update http avant-ops-cs-triage --location us-west1 --schedule="*/5 6-22 * * *"`). In a new Cloud Shell session, paste
   the variable lines and the `run()` definition from §8 first:

```bash
run avant-ops-cs-triage "*/5 6-22 * * *" cs-triage
```

Test it first from the Jobs page ("Customer service triage" → Run now). Guardrails for automatic
order changes are under the desk's Settings button (admins only). Auto-approve ships **off**.

The old desk artifact's tickets stay in the artifact (all are closed). Retire it once the app's desk
has handled a few days of mail.

## 10. Connections page (keys, status, alerts)

Settings → **Connections** (admins) shows a live status dot for every connection and takes the API keys.
A pasted key is tested, then stored in Secret Manager (`shopify-admin-token`, `anthropic-api-key`); it is
never shown again, and the app picks it up within 5 minutes. This replaces the `gcloud secrets` steps in §6
and §9 for the keys themselves.

One time, so the app can store keys (Cloud Shell):

```bash
gcloud projects add-iam-policy-binding avant-ops \
  --member=serviceAccount:avant-ops-app@avant-ops.iam.gserviceaccount.com --role=roles/secretmanager.admin
```

**Alerts.** The `connection-check` job tests everything and emails the Alerts address (Settings → General →
Alerts, default admin@avantclimbing.com) once when a connection starts failing (not again while it stays down). A scheduled job that fails
emails it once too, on its first failed run after a good one. Alerts are sent through the reports mailbox (§7), so if Gmail itself breaks the email can't
go out; the failure still shows on this page and in the Job Runs tab. Schedule the check hourly:

```bash
run avant-ops-connection-check "5 * * * *" connection-check
```

## 11. File storage (brand logos, reply attachments)

Team Notes → **Brand assets** keeps logos (web, print, black and white), and the desk attaches files to replies (uploads or
logos; donation and sponsorship replies get the logos on their own). Files live in a private Cloud Storage
bucket the app's service account can read and write. One time (Cloud Shell, Avant account):

```bash
gcloud storage buckets create gs://avant-hq-files --project avant-ops --location us-west1 \
  --uniform-bucket-level-access --public-access-prevention
gcloud storage buckets add-iam-policy-binding gs://avant-hq-files \
  --member=serviceAccount:avant-ops-app@avant-ops.iam.gserviceaccount.com --role=roles/storage.objectAdmin
gcloud run services update avant-ops --region us-west1 --update-env-vars FILES_BUCKET=avant-hq-files
gcloud run jobs update avant-ops-jobs --region us-west1 --update-env-vars FILES_BUCKET=avant-hq-files
```

Until `FILES_BUCKET` is set, Brand assets and the desk's Attach buttons say storage isn't set up; nothing else changes.

## 12. Claude connector (work on the desk and every section from Claude)

Claude reaches Avant HQ through a remote MCP server at `/api/mcp`: the desk tools, plus section tools
(list_sections, describe_section, find_records, get_record, update_record, add_records) for every table
the person's role can open. Claude's servers can't get through IAP,
so the connector runs as a **second Cloud Run service from the same image** (`avant-hq-connector`) with
`MCP_ONLY=1`: there, every page of the app is a 404 and only the connector's sign-in and `/api/mcp` answer.
People sign in to it with their Avant Google account (any active Avant HQ account); the Users tab decides
what they can do, area by area (View reads, Edit also changes), checked again on every call. Everything they do is signed with
their email, the same as on the desk screen.

One time (about 10 minutes, Avant account):

1. **Google sign-in client.** Google Cloud console → APIs & Services → Credentials → Create credentials →
   OAuth client ID → *Web application*, name "Avant HQ connector". Authorized redirect URI:
   `https://avant-hq-connector-1099317411441.us-west1.run.app/oauth/google`. Copy the client ID and secret.
   (The OAuth consent screen is already set to Internal, so only avantclimbing.com accounts can sign in.)
2. **Keys.** In Avant HQ → Settings → Connections, paste the client secret under *Google sign-in client
   secret*, and a long random password (40+ characters, from a password generator) under *Claude connector
   signing key*.
3. **The service** (Cloud Shell; replace CLIENT_ID):

```bash
REGION=us-west1
IMAGE=$(gcloud run services describe avant-ops --region $REGION --format='value(spec.template.spec.containers[0].image)')
ENV=$(gcloud run services describe avant-ops --region $REGION --format=json | python3 -c "import json,sys; e=json.load(sys.stdin)['spec']['template']['spec']['containers'][0].get('env',[]); print(','.join(f\"{x['name']}={x['value']}\" for x in e if 'value' in x))")
gcloud run deploy avant-hq-connector --image $IMAGE --region $REGION \
  --service-account avant-ops-app@avant-ops.iam.gserviceaccount.com \
  --no-invoker-iam-check --min-instances 0 --max-instances 3 \
  --set-env-vars "$ENV,MCP_ONLY=1,MCP_BASE_URL=https://avant-hq-connector-1099317411441.us-west1.run.app,GOOGLE_OAUTH_CLIENT_ID=CLIENT_ID" \
  --set-secrets SHOPIFY_ACCESS_TOKEN=shopify-admin-token:latest
curl -s https://avant-hq-connector-1099317411441.us-west1.run.app/.well-known/oauth-authorization-server   # should print JSON
```

   `--no-invoker-iam-check` lets Claude reach the service without making it public in IAM (it works with
   the org's domain-restricted sharing policy). The app's own sign-in protects it. Every merge to main
   updates this service too (cloudbuild.yaml).
4. **In Claude** (claude.ai → Settings → Connectors → Add custom connector): name "Avant HQ", URL
   `https://avant-hq-connector-1099317411441.us-west1.run.app/api/mcp`, then Connect and sign in with your
   Avant account. It then shows up in the Claude apps on your phone and computer too.

To cut someone off, change their role under Users (takes effect on their next call). To sign everyone
out, paste a new signing key.

## 13. PO mailbox (po@, for emailing POs to vendors)

POs must not go out from support@. "Email PO to vendor" stays off until this is done.

1. **Create the user.** Admin console → Directory → Users → Add new user → `po@avantclimbing.com`
   (first name "Avant", last name "Purchasing"). It needs a Gmail license so the app can send as it.
2. **Replies reach Brent.** Admin console → Apps → Google Workspace → Gmail → Routing → the same
   recipient address map used for support@ → add `po@avantclimbing.com` → `brent@avantclimbing.com`.
   The inbox pass (vendor replies lane) then sees vendor replies in Brent's mailbox.
3. **Reply as po@ from Brent's Gmail.** Brent's Gmail → Settings → Accounts → Send mail as → Add another
   email address → `po@avantclimbing.com` (keep "Treat as an alias"), then click the verification link
   (it arrives through the forward).
4. **Tell the app.** The domain-wide delegation from §7 already covers every user in the domain, so
   nothing changes there. Set the address on the service:
   ```
   gcloud run services update avant-ops --region us-west1 --update-env-vars PO_MAIL_FROM=po@avantclimbing.com
   gcloud run jobs update avant-ops-jobs --region us-west1 --update-env-vars PO_MAIL_FROM=po@avantclimbing.com
   ```
   (The job sends royalty statements from po@ after Wise shows a royalty paid.)
   The PO page then shows "From po@avantclimbing.com" next to Email PO to vendor.

## 14. Wise (draft payments)

HQ only drafts transfers; you approve and pay each one in Wise. It never funds a transfer.

1. In Wise: Settings → Developer tools → API tokens → Add new token. Start with a **Sandbox** token
   (wise-sandbox.com) if you want to try it with test money. HQ needs read access and the ability to
   create transfers.
2. In Avant HQ → Settings → Connections, paste it in the Wise box.
3. Settings → Wise payments: environment (Live or Sandbox), and leave the profile blank to use your
   business profile. Then on Finance → Invoices & payments, pick the Wise recipient for 3PL NL (and for
   each vendor you pay) from your saved Wise recipients.

## 15. Production specifications (Create production specifications)

The product page's "Create production specifications" copies the **Master Production Specifications** deck
(a Google Slides file at the top of the Production Documents folder) into the family's 01 Specs and fills its
`{{fields}}` from HQ. Filling uses the Google Slides API. One time, in Cloud Shell:

```bash
gcloud services enable slides.googleapis.com --project avant-ops
```

"Publish V#" uses the same API to stamp the version on the cover, and saves the PDF in the family's
01 Specs/Published.

Edit the master deck to change every new set of production specifications. Keep its name, and keep the
fields in double braces: `{{productName}}`, `{{sku}}`, `{{skuList}}`, `{{upc}}`, `{{upcList}}`,
`{{caseQty}}`, `{{caseBarcode}}`, `{{countryOfOrigin}}`, `{{hsCode}}`, `{{vendor}}`, `{{vendorContact}}`,
`{{vendorEmail}}`, `{{vendorPhone}}`, `{{vendorAddress}}`, `{{vendorAddressChinese}}`, `{{author}}`, `{{date}}`.

## 16. ShipHero instant receipts (PO Update webhook)

ShipHero can't get through IAP, so it calls the connector service from §12:
`https://avant-hq-connector-1099317411441.us-west1.run.app/api/shiphero/webhook` (override with
`SHIPHERO_WEBHOOK_URL` on the avant-ops service). Only that path, plus the connector's own, answers there, and
every call must carry ShipHero's signature.

One time, after the ShipHero tokens are saved: Settings → Connections → **Turn on instant receipts**. It
registers the "PO Update" webhook in ShipHero and saves the signing secret ShipHero shows once (Secret Manager,
`shiphero-webhook-secret`). Clicking it again replaces the webhook and the secret; **Turn off** removes it.
The ShipHero card on the same page turns yellow if the webhook is missing, points elsewhere, or ShipHero marks
it unhealthy. Needs the connector service from §12 to exist.

## 17. 17TRACK (live package tracking)

Desk tickets and POs show where a package is, from the carrier, once this is done. About 5 minutes.

1. **Account.** Sign up at [api.17track.net](https://api.17track.net) with the admin@ address. New accounts
   get 200 tracking numbers free (once); buy a plan under Billing when that runs low (the Connections card
   turns yellow at 20 left).
2. **Key.** 17TRACK dashboard → Settings → Security → copy the **Access key**. In Avant HQ → Settings →
   Connections, paste it in the *17TRACK API key* box. HQ tests it before saving.
3. **Webhook.** Back on Settings → Connections, the *17TRACK* section now shows a webhook address
   (`https://avant-hq-connector-…/api/tracking/17track?k=…`). In the 17TRACK dashboard → Settings →
   Webhook, choose version **V2.4**, paste the address and save. Treat it like a password. If you ever paste
   a new key, paste the new address too.

The webhook goes to the Claude connector service (§12), which has no IAP in front, so it has to exist
(it does). Without the webhook, tracking still updates every morning and when someone presses Refresh.

## 18. iPhone app (Avant HQ for iPhone, roadmap 28)

A native iPhone app (SwiftUI, in `ios/`), installed through TestFlight. It shows the same HQ pages as a
computer (so every new HQ feature is in the app the day it ships), plus native parts: a tab bar (Home,
To do, Note, Desk, Settings), Quick note with the camera that works offline, "Avant HQ note" in the share
sheet, PDFs and downloads in Quick Look, home-screen quick actions, the red count on the app icon, and
digest notifications at the times each person picks.

**How it signs in.** Google won't sign in inside an app's web view, and IAP only knows web sign-in, so the
app talks to the Claude connector service from §12 (no IAP) and signs in with the same Google client:
Apple's sign-in sheet → Google (Avant accounts only) → a one-time code back to the app (PKCE) → a session
token for that phone. Every page there answers only to a signed session, then checks the Users tab exactly
as behind IAP. Settings → iPhone app lists the signed-in phones; **Sign out** cuts one off within a minute.
Paste a new connector signing key (Connections) to sign every phone out. `PHONE_APP=off` on the connector
service turns phone sign-in off.

**How it's built.** Nobody needs a Mac: GitHub Actions (`.github/workflows/ios.yml`) compiles the app on
every change under `ios/`, and on merges to main (plus once a month, since TestFlight builds expire after
90 days) signs it and uploads it to TestFlight. Change the app in `ios/`, merge, and the new build shows up
in TestFlight within about 30 minutes. People who installed it get it automatically.

One time (Brent):

1. **Apple Developer Program, as Avant Climbing** ($99/year): [developer.apple.com/programs/enroll](https://developer.apple.com/programs/enroll)
   (or the Apple Developer app on your iPhone, which is quicker). Enroll as an *organization*: it needs
   Avant's legal name, a D-U-N-S number (free; Apple's form looks it up or requests one, which can take a few
   days), the avantclimbing.com website, and an Apple Account with an @avantclimbing.com email.
2. **App ID.** developer.apple.com → Certificates, IDs & Profiles → Identifiers → + → App IDs → App →
   description "Avant HQ", Bundle ID (explicit) `com.avantclimbing.hq`, tick **Push Notifications** → Register.
3. **The app in App Store Connect.** [appstoreconnect.apple.com](https://appstoreconnect.apple.com) → Apps →
   + → New App: iOS, name "Avant HQ" (if taken, "Avant HQ Team"), English, bundle ID `com.avantclimbing.hq`,
   SKU `avant-hq`, Full access. Nothing else on that page is needed: the app stays in TestFlight, never on
   the public App Store.
4. **Key for the GitHub builds.** App Store Connect → Users and Access → Integrations → App Store Connect API
   → Team Keys → + : name "GitHub builds", access **Admin** (it creates the signing certificate in Apple's
   cloud). Download the .p8 (only once), and note the Key ID and the Issuer ID shown above the list.
5. **Four GitHub secrets.** github.com/brentACI/avant-ops → Settings → Secrets and variables → Actions →
   New repository secret, four times:
   `APPSTORE_KEY_ID` (Key ID), `APPSTORE_ISSUER_ID` (Issuer ID), `APPSTORE_KEY_P8` (open the .p8 in
   TextEdit and paste all of it), `APPLE_TEAM_ID` (developer.apple.com → Account → Membership details → Team ID).
6. **First build.** github.com/brentACI/avant-ops → Actions → "iOS app" → Run workflow (branch main). About
   15 minutes, then Apple processes it (10–30 minutes; you get an email).
7. **TestFlight.** App Store Connect → Avant HQ → TestFlight → Internal Testing → + → group "Avant team",
   add yourself (and later anyone on the team: they need an App Store Connect user, role Developer or
   Marketing is enough), turn on automatic distribution. On the iPhone, install **TestFlight** from the
   App Store, open the invite email, install Avant HQ. Internal testers need no App Review.
8. **Notifications key.** developer.apple.com → Keys → + → name "Avant HQ push", tick **Apple Push
   Notifications service (APNs)** (Sandbox & Production) → Download the .p8. In HQ: Settings → Connections →
   *Apple push key (iPhone app notifications)*: paste all of it. Then Settings → General → *iPhone app*: the
   Key ID (from the file name `AuthKey_XXXXXXXXXX.p8`) and your Team ID. The *Apple push* card on Connections
   turns green when Apple accepts it.
9. **Room for the app.** Paste `setup-iphone-app.sh` (project files, iphone-app folder) into Cloud Shell. It
   gives the connector service the main app's memory and CPU (it was sized for Claude's connector alone).
10. **On the phone.** Open Avant HQ → Sign in with your Avant Google account → Allow notifications. Settings
   tab → Notifications: pick your times (default 7 AM, every day, with yesterday's sales), then
   **Send my digest now** to try it.

Digests are sent by the hourly connection check at :05, so no new schedule is needed. Each phone gets each
hour once; a phone whose address Apple reports dead stops getting them until the app opens again.
