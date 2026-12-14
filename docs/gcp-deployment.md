# GCP Cloud Run Deployment Guide

This guide documents every one-time setup step required in **Google Cloud Platform (GCP)**, **GitHub**, **Google OAuth**, and your external databases to run the automated keyless CD pipeline in [`.github/workflows/deploy-gcp.yml`](../.github/workflows/deploy-gcp.yml).

---

## 1. Architecture Overview

```mermaid
flowchart LR
    Browser["User Browser"] -->|HTTPS| Frontend["Cloud Run Service: boardgamerules-frontend (Nginx SPA + /api/ proxy)"]
    Frontend -->|"/api/* (BACKEND_ORIGIN)"| Backend["Cloud Run Service: boardgamerules-api (FastAPI + uvicorn)"]
    Backend -->|"Save uploaded PDFs"| GCS["GCS Bucket: incoming/ processed/ failed/"]
    Backend -->|"Read/Write metadata & history"| Mongo["MongoDB Atlas"]
    Backend -->|"Vector search & indexing"| Qdrant["Qdrant Cloud"]
    Backend -->|"Vertex AI IAM or API key"| Gemini["Gemini / Vertex AI"]
    BatchJob["Cloud Run Job: boardgamerules-batch"] -->|"List/Read/Move PDFs"| GCS
    BatchJob -->|"Index chunks"| Qdrant
    BatchJob -->|"Save manual status"| Mongo
    BatchJob -->|"Embed chunks"| Gemini
```

- **Keyless CI/CD**: GitHub Actions authenticates to GCP via **Workload Identity Federation (OIDC)**—no static JSON service account keys are created or stored.
- **Immutable Digests**: Every Cloud Run Service and Job deploys an exact Artifact Registry `@sha256:...` image digest built from the commit that passed `CI`.
- **Default-Deny Login Allowlist**: By default (`ENFORCE_EMAIL_ALLOWLIST=true`), only emails listed in `ALLOWED_EMAILS` or `ADMIN_EMAILS` can sign in or hold an active session.

---

## 2. Prerequisites

1. A **GCP Project** with billing enabled.
2. [`gcloud`](https://cloud.google.com/sdk/docs/install) CLI installed and authenticated (`gcloud auth login`).
3. A **MongoDB Atlas** cluster (M0 free tier works) and its connection URI (`mongodb+srv://...`).
4. A **Qdrant Cloud** cluster (free tier works), its URL (`https://<cluster>:6333`), and API key.
5. A **Google Cloud OAuth 2.0 Web Client ID** (configured in Step 7 below).

---

## 3. Step-by-Step GCP Bootstrap (`gcloud`)

Export these shell variables first (replace `<...>` with your values):

```bash
export PROJECT_ID="your-gcp-project-id"
export GCP_REGION="europe-north1"
export VERTEX_AI_LOCATION="europe-west4"
export AR_REPO="boardgamerules"
export BUCKET_NAME="${PROJECT_ID}-rulebooks"
export GITHUB_OWNER="your-github-username"
export GITHUB_REPO="BoardGameRules"

gcloud config set project "${PROJECT_ID}"
```

### Step 3.1: Enable Required GCP APIs

```bash
gcloud services enable \
  run.googleapis.com \
  artifactregistry.googleapis.com \
  storage.googleapis.com \
  secretmanager.googleapis.com \
  iam.googleapis.com \
  iamcredentials.googleapis.com \
  sts.googleapis.com \
  aiplatform.googleapis.com \
  cloudscheduler.googleapis.com
```

### Step 3.2: Create Artifact Registry Repository & Free-Tier Cleanup Policy

```bash
gcloud artifacts repositories create "${AR_REPO}" \
  --repository-format=docker \
  --location="${GCP_REGION}" \
  --description="BoardGameRules container images"
```

Keep Artifact Registry storage under the 0.5 GB free tier by deleting untagged/old image versions:

```bash
cat <<'EOF' > /tmp/ar-cleanup-policy.json
[
  {
    "name": "delete-old-untagged",
    "action": {"type": "Delete"},
    "condition": {"tagState": "UNTAGGED", "olderThan": "604800s"}
  },
  {
    "name": "keep-recent-tagged",
    "action": {"type": "Keep"},
    "mostRecentVersions": {"keepCount": 5}
  }
]
EOF

gcloud artifacts repositories set-cleanup-policies "${AR_REPO}" \
  --location="${GCP_REGION}" \
  --policy=/tmp/ar-cleanup-policy.json
```

### Step 3.3: Create the GCS Rulebooks Bucket

```bash
gcloud storage buckets create "gs://${BUCKET_NAME}" \
  --location="${GCP_REGION}" \
  --uniform-bucket-level-access \
  --public-access-prevention
```

### Step 3.4: Create 4 Least-Privilege Service Accounts

| Service Account | Purpose | Key Permissions |
| :--- | :--- | :--- |
| `github-deployer` | Used by GitHub Actions OIDC to push images and deploy Cloud Run | `artifactregistry.writer`, `run.developer`, `iam.serviceAccountUser` (per runtime SA only) |
| `boardgamerules-api` | Runtime identity for Backend API Cloud Run Service | `storage.objectCreator` (bucket), `aiplatform.user`, secret access (`mongodb-uri`, `qdrant-api-key`, `auth-secret-key`) |
| `boardgamerules-batch` | Runtime identity for Batch Worker Cloud Run Job | `storage.objectUser` (bucket), `aiplatform.user`, secret access (`mongodb-uri`, `qdrant-api-key`) — **no** `auth-secret-key` |
| `boardgamerules-frontend` | Runtime identity for Nginx SPA Cloud Run Service | Zero GCS, Secret Manager, or Vertex AI permissions |

```bash
for sa in github-deployer boardgamerules-api boardgamerules-batch boardgamerules-frontend; do
  gcloud iam service-accounts create "${sa}" --display-name="${sa}"
done

DEPLOYER_SA="github-deployer@${PROJECT_ID}.iam.gserviceaccount.com"
API_SA="boardgamerules-api@${PROJECT_ID}.iam.gserviceaccount.com"
BATCH_SA="boardgamerules-batch@${PROJECT_ID}.iam.gserviceaccount.com"
FRONTEND_SA="boardgamerules-frontend@${PROJECT_ID}.iam.gserviceaccount.com"

# Deployer: push images + deploy Cloud Run Services/Jobs
gcloud projects add-iam-policy-binding "${PROJECT_ID}" \
  --member="serviceAccount:${DEPLOYER_SA}" \
  --role="roles/artifactregistry.writer"

gcloud projects add-iam-policy-binding "${PROJECT_ID}" \
  --member="serviceAccount:${DEPLOYER_SA}" \
  --role="roles/run.developer"

# Deployer: allow acting as ONLY the 3 runtime Service Accounts (never project-wide)
for runtime_sa in "${API_SA}" "${BATCH_SA}" "${FRONTEND_SA}"; do
  gcloud iam service-accounts add-iam-policy-binding "${runtime_sa}" \
    --member="serviceAccount:${DEPLOYER_SA}" \
    --role="roles/iam.serviceAccountUser"
done

# GCS Bucket: API only uploads new incoming PDFs; Batch reads, copies, and deletes
gcloud storage buckets add-iam-policy-binding "gs://${BUCKET_NAME}" \
  --member="serviceAccount:${API_SA}" \
  --role="roles/storage.objectCreator"

gcloud storage buckets add-iam-policy-binding "gs://${BUCKET_NAME}" \
  --member="serviceAccount:${BATCH_SA}" \
  --role="roles/storage.objectUser"

# Vertex AI IAM (required when GOOGLE_GENAI_USE_VERTEXAI=true)
for ai_sa in "${API_SA}" "${BATCH_SA}"; do
  gcloud projects add-iam-policy-binding "${PROJECT_ID}" \
    --member="serviceAccount:${ai_sa}" \
    --role="roles/aiplatform.user"
done
```

### Step 3.5: Configure Keyless GitHub OIDC (Workload Identity Federation)

Restrict the OIDC provider strictly to your repository's `master` branch so pull requests or other branches cannot impersonate the deployer service account:

```bash
export PROJECT_NUMBER="$(gcloud projects describe "${PROJECT_ID}" --format='value(projectNumber)')"

gcloud iam workload-identity-pools create "github-pool" \
  --location="global" \
  --display-name="GitHub Actions Pool"

gcloud iam workload-identity-pools providers create-oidc "github-provider" \
  --location="global" \
  --workload-identity-pool="github-pool" \
  --display-name="GitHub Actions OIDC" \
  --issuer-uri="https://token.actions.githubusercontent.com" \
  --attribute-mapping="google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.ref=assertion.ref" \
  --attribute-condition="assertion.repository == '${GITHUB_OWNER}/${GITHUB_REPO}' && assertion.ref == 'refs/heads/master'"

gcloud iam service-accounts add-iam-policy-binding "${DEPLOYER_SA}" \
  --role="roles/iam.workloadIdentityUser" \
  --member="principalSet://iam.googleapis.com/projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/github-pool/attribute.repository/${GITHUB_OWNER}/${GITHUB_REPO}"

# Print the value for GitHub variable GCP_WORKLOAD_IDENTITY_PROVIDER:
echo "projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/github-pool/providers/github-provider"
```

### Step 3.6: Create Secret Manager Secrets & Grant Per-Secret Access

```bash
# Generate a strong 64-character AUTH_SECRET_KEY:
openssl rand -hex 32 | tr -d '\n' | gcloud secrets create auth-secret-key --data-file=-

# Create MongoDB Atlas URI and Qdrant Cloud API Key secrets (paste value, press Enter, then Ctrl-D):
gcloud secrets create mongodb-uri --replication-policy="automatic"
printf '%s' 'mongodb+srv://USER:PASS@cluster.mongodb.net/?retryWrites=true&w=majority' | gcloud secrets versions add mongodb-uri --data-file=-

gcloud secrets create qdrant-api-key --replication-policy="automatic"
printf '%s' 'YOUR_QDRANT_API_KEY' | gcloud secrets versions add qdrant-api-key --data-file=-

# Optional: only needed if you set GitHub variable GOOGLE_GENAI_USE_VERTEXAI="false"
# gcloud secrets create gemini-api-key --replication-policy="automatic"
# printf '%s' 'YOUR_GEMINI_API_KEY' | gcloud secrets versions add gemini-api-key --data-file=-

# Grant least-privilege secret access:
for secret in mongodb-uri qdrant-api-key; do
  gcloud secrets add-iam-policy-binding "${secret}" \
    --member="serviceAccount:${API_SA}" \
    --role="roles/secretmanager.secretAccessor"
  gcloud secrets add-iam-policy-binding "${secret}" \
    --member="serviceAccount:${BATCH_SA}" \
    --role="roles/secretmanager.secretAccessor"
done

# Only the API service needs AUTH_SECRET_KEY:
gcloud secrets add-iam-policy-binding "auth-secret-key" \
  --member="serviceAccount:${API_SA}" \
  --role="roles/secretmanager.secretAccessor"
```

---

## 4. Google OAuth 2.0 Client Setup

1. Open **Google Cloud Console → APIs & Services → Google Auth Platform (OAuth consent screen)** and configure your app name & support email.
2. Under **Clients → Create Client → Web application**:
   - Copy the **Client ID** (`...apps.googleusercontent.com`) into GitHub variable `GOOGLE_OAUTH_CLIENT_ID`.
3. After your **first** Cloud Run deployment succeeds (the workflow prints `Deployed Frontend URL: https://...run.app`):
   - Add that exact `https://...run.app` URL under **Authorized JavaScript origins** in your OAuth Web Client settings.
   - *(No Authorized redirect URI is required because `@react-oauth/google` uses the popup/One-Tap ID token flow.)*

---

## 5. GitHub Repository & Environment Configuration

In your GitHub repository: **Settings → Environments → New environment → `production`** (recommended so production deploys can have reviewers or branch protection), or under **Settings → Secrets and variables → Actions → Variables**.

> No static `GCP_SA_KEY` secret is needed! Only **Variables** are configured on GitHub because all runtime secrets live in Google Secret Manager.

| Variable Name | Required | Default | Description |
| :--- | :---: | :--- | :--- |
| `GCP_PROJECT_ID` | Yes | — | Your GCP Project ID |
| `GCP_WORKLOAD_IDENTITY_PROVIDER` | Yes | — | Output from Step 3.5 (`projects/.../providers/github-provider`) |
| `GCP_DEPLOYER_SERVICE_ACCOUNT` | Yes | — | `github-deployer@<PROJECT_ID>.iam.gserviceaccount.com` |
| `GCS_RULEBOOKS_BUCKET` | Yes | — | Bare GCS bucket name from Step 3.3 (no `gs://`) |
| `GOOGLE_OAUTH_CLIENT_ID` | Yes | — | Google OAuth 2.0 Web Client ID |
| `QDRANT_URL` | Yes | — | Qdrant Cloud URL (`https://<id>.cloud.qdrant.io:6333`) |
| `ADMIN_EMAILS` | Yes* | `""` | Comma-separated admin Gmail/Google emails |
| `ALLOWED_EMAILS` | Yes* | `""` | Comma-separated non-admin emails permitted to log in |
| `ENFORCE_EMAIL_ALLOWLIST` | No | `true` | Keep `true` for default-deny allowlist; set `false` for public Google login |
| `GCP_REGION` | No | `europe-north1` | Cloud Run, Artifact Registry & GCS region |
| `VERTEX_AI_LOCATION` | No | `europe-west4` | Vertex AI Gemini model region (kept separate from Cloud Run region) |
| `GOOGLE_GENAI_USE_VERTEXAI` | No | `true` | `true` for keyless Vertex AI IAM; `false` to use Secret Manager `gemini-api-key` |
| `GCP_ARTIFACT_REGISTRY_REPO` | No | `boardgamerules` | Artifact Registry Docker repo name |
| `MONGODB_DATABASE` | No | `boardgamerules` | MongoDB database name |
| `QDRANT_COLLECTION_NAME` | No | `rulebook_chunks` | Qdrant collection name |
| `QDRANT_VECTOR_SIZE` | No | `768` | Embedding vector dimensions |
| `GEMINI_MODEL` | No | `gemini-3.5-flash-lite` | Gemini model for summaries & Q&A |
| `GEMINI_EMBEDDING_MODEL` | No | `gemini-embedding-001` | Gemini embedding model |

*\*When `ENFORCE_EMAIL_ALLOWLIST=true` (default), at least one email must be set in `ADMIN_EMAILS` or `ALLOWED_EMAILS`. Admins are automatically permitted to log in.*

### Adding or Removing Allowed Users Later
Update `ALLOWED_EMAILS` (or `ADMIN_EMAILS`) in GitHub Variables and re-run the **Deploy to GCP Cloud Run** workflow (or update the Cloud Run service env var directly). Any removed email's existing JWT is rejected immediately on its next API call.

---

## 6. External Database Networking & Batch Job Execution

- **MongoDB Atlas Network Access**: Cloud Run uses dynamic outbound IPs by default. For low-cost/portfolio deployments, allow `0.0.0.0/0` in MongoDB Atlas Network Access (protected by strong database credentials + TLS). For strict IP allowlisting, attach a VPC Connector + Cloud NAT static IP to the Cloud Run service and job.
- **Trigger the Batch Ingestion Job Manually**:
  ```bash
  # Upload a PDF to incoming/ in GCS, then run the Cloud Run Job:
  gcloud storage cp my-game.pdf "gs://${BUCKET_NAME}/incoming/my-game.pdf"
  gcloud run jobs execute boardgamerules-batch --region="${GCP_REGION}" --wait
  ```
- **Optional Scheduled Ingestion (Cloud Scheduler)**:
  ```bash
  gcloud scheduler jobs create http boardgamerules-batch-hourly \
    --location="${GCP_REGION}" \
    --schedule="0 * * * *" \
    --uri="https://${GCP_REGION}-run.googleapis.com/apis/run.googleapis.com/v1/namespaces/${PROJECT_ID}/jobs/boardgamerules-batch:run" \
    --http-method=POST \
    --oauth-service-account-email="${DEPLOYER_SA}"
  ```
  *(Note: if using `DEPLOYER_SA` for Cloud Scheduler, also grant it `roles/run.invoker` on the `boardgamerules-batch` job.)*

---

## 7. First Deployment Verification Checklist

1. Push to `master` (or trigger **Deploy to GCP Cloud Run** manually via **Actions → Run workflow**).
2. Confirm both `/health` smoke checks pass at the end of the workflow and copy the `Deployed Frontend URL`.
3. Add the `Deployed Frontend URL` to **Google OAuth Authorized JavaScript origins** (Step 4).
4. Open the Frontend URL in a browser:
   - Sign in with an email listed in `ALLOWED_EMAILS` or `ADMIN_EMAILS` -> succeeds.
   - Sign in with a non-allowlisted Google account -> denied with HTTP `403`.
   - Search a game, run Quick Recap & Q&A, save to History, delete a History entry, and (as admin) upload a PDF + execute `gcloud run jobs execute boardgamerules-batch`.
