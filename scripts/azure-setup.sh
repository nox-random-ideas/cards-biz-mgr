#!/usr/bin/env bash
# One-time Azure setup for Card Shop HQ. Run it in Azure Cloud Shell (Bash):
#   https://shell.azure.com
# First sign in to GitHub in your browser (works with "Continue with Google"):
#   gh auth login --hostname github.com --git-protocol https --web
#
#   GITHUB_REPO="your-user/your-fork" ALLOWED_EMAILS="you@example.com" bash scripts/azure-setup.sh
#
# Optional settings (only set when you pass them; nothing secret is ever written to the repo):
#   GOOGLE_CLIENT_ID    Google sign-in (see README)          PLATFORM_ADMINS  who approves credit packs
#   ANTHROPIC_API_KEY   AI card reading with shop credits    FIRECRAWL_API_KEY  the deal finder
#   RG, LOCATION, PLAN, SKU                                   Azure names, region and size
# It is safe to re-run: it reuses anything that already exists.
set -euo pipefail

RG="${RG:-cards-biz-mgr-rg}"
LOCATION="${LOCATION:-westus2}"
PLAN="${PLAN:-cards-biz-mgr-plan}"
SKU="${SKU:-B1}"                       # B1 ≈ US$13/month. F1 is free but sleeps and has daily CPU limits.
# The GitHub repo that deploys here: your fork (read from this checkout's git remote if not given).
if [ -z "${GITHUB_REPO:-}" ]; then
  REMOTE_URL=$(git remote get-url origin 2>/dev/null || true)
  if [[ "$REMOTE_URL" =~ github\.com(:[0-9]+)?[:/]+([A-Za-z0-9_.-]+)/([A-Za-z0-9_.-]+) ]]; then
    GITHUB_REPO="${BASH_REMATCH[2]}/${BASH_REMATCH[3]%.git}"
  fi
fi
if [[ ! "${GITHUB_REPO:-}" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]]; then
  echo "Set GITHUB_REPO=owner/repo (your fork on GitHub), e.g. GITHUB_REPO=alice/cards-biz-mgr bash scripts/azure-setup.sh"
  exit 1
fi
ALLOWED_EMAILS="${ALLOWED_EMAILS:-}"
GOOGLE_CLIENT_ID="${GOOGLE_CLIENT_ID:-}"
PLATFORM_ADMINS="${PLATFORM_ADMINS:-}"
ANTHROPIC_API_KEY="${ANTHROPIC_API_KEY:-}"
FIRECRAWL_API_KEY="${FIRECRAWL_API_KEY:-}"

say() { printf '\n\033[1;35m▶ %s\033[0m\n' "$*"; }

SUB_ID=$(az account show --query id -o tsv)
TENANT_ID=$(az account show --query tenantId -o tsv)
say "Using subscription $SUB_ID"

say "Resource group $RG ($LOCATION)"
az group create -n "$RG" -l "$LOCATION" -o none

# Reuse the web app if this script ran before, otherwise pick a unique name.
APP=$(az webapp list -g "$RG" --query "[0].name" -o tsv 2>/dev/null || true)
if [ -z "$APP" ]; then
  APP="cards-biz-mgr-$(head -c 4 /dev/urandom | od -An -tx1 | tr -d ' \n')"
  say "App Service plan ($SKU) and web app $APP"
  az appservice plan create -g "$RG" -n "$PLAN" --is-linux --sku "$SKU" -o none
  az webapp create -g "$RG" -p "$PLAN" -n "$APP" --runtime "NODE:22-lts" -o none
else
  say "Reusing web app $APP"
fi

say "Configuring the app"
SETTINGS=(SCM_DO_BUILD_DURING_DEPLOYMENT=false WEBSITES_ENABLE_APP_SERVICE_STORAGE=true NODE_ENV=production)
EXISTING_SECRET=$(az webapp config appsettings list -g "$RG" -n "$APP" --query "[?name=='SESSION_SECRET'].value" -o tsv)
[ -z "$EXISTING_SECRET" ] && SETTINGS+=("SESSION_SECRET=$(head -c 48 /dev/urandom | base64 | tr -d '\n/+=')")
[ -n "$ALLOWED_EMAILS" ] && SETTINGS+=("ALLOWED_EMAILS=$ALLOWED_EMAILS")
[ -n "$GOOGLE_CLIENT_ID" ] && SETTINGS+=("GOOGLE_CLIENT_ID=$GOOGLE_CLIENT_ID")
[ -n "$PLATFORM_ADMINS" ] && SETTINGS+=("PLATFORM_ADMINS=$PLATFORM_ADMINS")
[ -n "$ANTHROPIC_API_KEY" ] && SETTINGS+=("ANTHROPIC_API_KEY=$ANTHROPIC_API_KEY")
[ -n "$FIRECRAWL_API_KEY" ] && SETTINGS+=("FIRECRAWL_API_KEY=$FIRECRAWL_API_KEY")
az webapp config appsettings set -g "$RG" -n "$APP" --settings "${SETTINGS[@]}" -o none
az webapp config set -g "$RG" -n "$APP" --startup-file "node server/index.js" --http20-enabled true \
  --min-tls-version 1.2 --ftps-state Disabled -o none
[ "$SKU" != "F1" ] && az webapp config set -g "$RG" -n "$APP" --always-on true -o none
az webapp update -g "$RG" -n "$APP" --https-only true -o none
az webapp config set -g "$RG" -n "$APP" --generic-configurations '{"healthCheckPath":"/api/health"}' -o none

say "Letting GitHub Actions deploy (no passwords stored)"
SP_NAME="github-deploy-cards-biz-mgr"
CLIENT_ID=$(az ad app list --display-name "$SP_NAME" --query "[0].appId" -o tsv)
if [ -z "$CLIENT_ID" ]; then
  CLIENT_ID=$(az ad app create --display-name "$SP_NAME" --query appId -o tsv)
  az ad sp create --id "$CLIENT_ID" -o none
  sleep 20 # give Microsoft Entra a moment
fi
# GitHub sends one of two "subject" formats depending on the repo/org settings:
#   classic:   repo:OWNER/REPO:ref:refs/heads/main
#   with IDs:  repo:OWNER@OWNER_ID/REPO@REPO_ID:ref:refs/heads/main
# Register both so deploys work either way.
add_fed_cred() { # name subject
  if ! az ad app federated-credential list --id "$CLIENT_ID" --query "[?name=='$1']" -o tsv | grep -q .; then
    az ad app federated-credential create --id "$CLIENT_ID" --parameters "{
      \"name\": \"$1\",
      \"issuer\": \"https://token.actions.githubusercontent.com\",
      \"subject\": \"$2\",
      \"audiences\": [\"api://AzureADTokenExchange\"]
    }" -o none
  fi
}
add_fed_cred github-main "repo:${GITHUB_REPO}:ref:refs/heads/main"
OWNER="${GITHUB_REPO%%/*}"; REPO_NAME="${GITHUB_REPO##*/}"
OWNER_ID="${GITHUB_OWNER_ID:-}"; REPO_ID="${GITHUB_REPO_ID:-}"
if [ -z "$REPO_ID" ] && command -v gh >/dev/null && gh auth status >/dev/null 2>&1; then
  OWNER_ID=$(gh api "repos/$GITHUB_REPO" --jq .owner.id)
  REPO_ID=$(gh api "repos/$GITHUB_REPO" --jq .id)
fi
if [ -n "$OWNER_ID" ] && [ -n "$REPO_ID" ]; then
  add_fed_cred github-main-ids "repo:${OWNER}@${OWNER_ID}/${REPO_NAME}@${REPO_ID}:ref:refs/heads/main"
else
  echo "Note: sign in with 'gh auth login --web' and re-run if deploys fail with 'No matching federated identity'."
fi
APP_ID=$(az webapp show -g "$RG" -n "$APP" --query id -o tsv)
az role assignment create --assignee "$CLIENT_ID" --role "Website Contributor" --scope "$APP_ID" -o none 2>/dev/null || true

URL="https://${APP}.azurewebsites.net"

if command -v gh >/dev/null && gh auth status >/dev/null 2>&1; then
  say "Saving deploy settings to GitHub ($GITHUB_REPO)"
  gh secret set AZURE_CLIENT_ID -R "$GITHUB_REPO" -b "$CLIENT_ID"
  gh secret set AZURE_TENANT_ID -R "$GITHUB_REPO" -b "$TENANT_ID"
  gh secret set AZURE_SUBSCRIPTION_ID -R "$GITHUB_REPO" -b "$SUB_ID"
  gh variable set AZURE_WEBAPP_NAME -R "$GITHUB_REPO" -b "$APP"
  if gh workflow run deploy.yml -R "$GITHUB_REPO"; then echo "Deploy started: https://github.com/$GITHUB_REPO/actions"
  else echo "Couldn't start the deploy. Open https://github.com/$GITHUB_REPO/actions, enable workflows (forks start with them off), then run \"Test & deploy to Azure\"."; fi
  GH_DONE=1
fi

cat <<MSG

==================== DONE ====================
Your app's address:  $URL

MSG
if [ -z "${GH_DONE:-}" ]; then cat <<MSG
Add these in GitHub → $GITHUB_REPO → Settings → Secrets and variables → Actions:
  Secrets:   AZURE_CLIENT_ID       = $CLIENT_ID
             AZURE_TENANT_ID       = $TENANT_ID
             AZURE_SUBSCRIPTION_ID = $SUB_ID
  Variable:  AZURE_WEBAPP_NAME     = $APP
Then: Actions tab → "Test & deploy to Azure" → Run workflow.

MSG
fi
if [ -z "$GOOGLE_CLIENT_ID" ] && [ -z "$(az webapp config appsettings list -g "$RG" -n "$APP" --query "[?name=='GOOGLE_CLIENT_ID'].value" -o tsv)" ]; then cat <<MSG
Next, turn on Google sign-in (see README "Google sign-in"):
  Authorized JavaScript origin to use:  $URL
  Then run:  GOOGLE_CLIENT_ID="<your client id>" bash azure-setup.sh
MSG
fi
