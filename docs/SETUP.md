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

Merge to `main`, then run the same `gcloud run deploy` command. Automatic deploys on merge can be
added later with Cloud Build.

Reference: [Configure IAP for Cloud Run](https://docs.cloud.google.com/run/docs/securing/identity-aware-proxy-cloud-run).
