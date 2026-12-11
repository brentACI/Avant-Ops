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

## 6. Shopify (order changes)

The Order changes screen talks to Shopify as its own app. Shopify no longer lets you make "custom apps"
in the store admin, so the app is made in Shopify's **Dev Dashboard** and signs in with its client ID
and secret (the "client credentials grant"). Tokens last 24 hours and the app renews them itself.

1. Go to the [Dev Dashboard](https://dev.shopify.com/dashboard) with the account that owns the store,
   and click **Create app** → **Start from Dev Dashboard**. Name it "Avant Ops".
2. Under **Versions** → create a version with these **Admin API access scopes**, then **Release** it:
   `read_orders`, `write_orders`, `write_order_edits`, `read_products`, `read_inventory`,
   `read_merchant_managed_fulfillment_orders`, `read_third_party_fulfillment_orders`,
   `read_assigned_fulfillment_orders`.
3. **Install** the app on the Avant store (Home → Install app → pick the store). The store must be in
   the same Shopify organization as the app.
4. Under **Settings**, copy the **Client ID** and **Client secret**. Don't paste the secret into chat,
   email or a file in this repo.
5. Store the secret in Google Secret Manager and give the app's service account access (Cloud Shell):

   ```bash
   printf '%s' 'PASTE-THE-CLIENT-SECRET' | gcloud secrets create shopify-client-secret --data-file=- --project avant-ops
   gcloud secrets add-iam-policy-binding shopify-client-secret --project avant-ops \
     --member serviceAccount:avant-ops-app@avant-ops.iam.gserviceaccount.com --role roles/secretmanager.secretAccessor
   ```

6. Point the Cloud Run service at it (one time; later deploys keep these settings):

   ```bash
   gcloud run services update avant-ops --region us-west1 --project avant-ops \
     --update-env-vars SHOPIFY_STORE=c75c99-4.myshopify.com,SHOPIFY_CLIENT_ID=PASTE-THE-CLIENT-ID \
     --update-secrets SHOPIFY_CLIENT_SECRET=shopify-client-secret:latest
   ```

7. Open **Order changes** in the app. The red "Shopify isn't connected" note should be gone.
   Auto-approve starts **off**: try a request or two (they wait for your Approve), then switch it on
   under **Guardrail settings**.

Locally, put the same three variables in `.env.local` (see `.env.example`).
