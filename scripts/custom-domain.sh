#!/usr/bin/env bash
# Point a custom domain (a subdomain like shop.example.com) at the app,
# with a free auto-renewing HTTPS certificate. Run in Azure Cloud Shell:
#
#   HOST=shop.example.com bash scripts/custom-domain.sh
#
# If the domain's DNS is hosted in Azure DNS (in this subscription),
# the records are created for you. Otherwise the script prints the 2 records
# to add at your domain registrar and waits until they work.
set -euo pipefail

HOST="${HOST:-}"
[ -z "$HOST" ] && { echo "Set HOST to your subdomain, e.g. HOST=shop.example.com bash scripts/custom-domain.sh"; exit 1; }
RG="${RG:-cards-biz-mgr-rg}"
lower() { printf %s "$1" | tr "[:upper:]" "[:lower:]"; } # works on old macOS bash too
HOST=$(lower "$HOST")
# The DNS zone is everything after the first label, unless you pass ZONE (for names like a.b.example.co.uk).
ZONE=$(lower "${ZONE:-${HOST#*.}}")
[[ "$HOST" == *".$ZONE" ]] || { echo "HOST ($HOST) must end with .$ZONE"; exit 1; }
SUB="${HOST%.$ZONE}"
[[ "$ZONE" == *.* && -n "$SUB" ]] || { echo "Use a subdomain like shop.example.com (an apex domain like example.com can't use a CNAME)."; exit 1; }

say() { printf '\n\033[1;35m▶ %s\033[0m\n' "$*"; }

APP=$(az webapp list -g "$RG" --query "[0].name" -o tsv)
[ -z "$APP" ] && { echo "No web app found in $RG. Run scripts/azure-setup.sh first."; exit 1; }
TARGET="${APP}.azurewebsites.net"
VERIFY_ID=$(az webapp show -g "$RG" -n "$APP" --query customDomainVerificationId -o tsv)
say "App: $APP  →  https://$HOST"

ZONE_RG=$(az network dns zone list --query "[?name=='$ZONE'].resourceGroup | [0]" -o tsv 2>/dev/null || true)
if [ -n "$ZONE_RG" ]; then
  say "Found Azure DNS zone $ZONE (resource group $ZONE_RG). Creating records…"
  az network dns record-set cname set-record -g "$ZONE_RG" -z "$ZONE" -n "$SUB" -c "$TARGET" -o none
  az network dns record-set txt delete -g "$ZONE_RG" -z "$ZONE" -n "asuid.$SUB" --yes -o none 2>/dev/null || true
  az network dns record-set txt add-record -g "$ZONE_RG" -z "$ZONE" -n "asuid.$SUB" -v "$VERIFY_ID" -o none
else
  cat <<MSG

$ZONE's DNS is not in this Azure subscription, so add these 2 records
where you manage the domain (GoDaddy, Namecheap, Cloudflare, Squarespace…):

  Type   Name / Host           Value
  -----  --------------------  ------------------------------------------
  CNAME  $SUB                  $TARGET
  TXT    asuid.$SUB            $VERIFY_ID

(Cloudflare: set the CNAME to "DNS only" / grey cloud, not proxied.)
The script will keep checking and continue as soon as they work.
MSG
fi

ALREADY=$(az webapp show -g "$RG" -n "$APP" --query "hostNames[?@=='$HOST'] | [0]" -o tsv)
if [ -n "$ALREADY" ]; then
  say "$HOST is already connected to the app."
else
say "Adding $HOST to the app (waits for DNS, up to ~30 minutes)…"
for i in $(seq 1 60); do
  if az webapp config hostname add -g "$RG" --webapp-name "$APP" --hostname "$HOST" -o none 2>/dev/null; then
    echo "Domain added."; break
  fi
  [ "$i" = 60 ] && { echo "DNS still not ready. Check the 2 records above, then run this script again."; exit 1; }
  printf '.'; sleep 30
done
fi

say "Creating a free HTTPS certificate (can take a few minutes)…"
THUMB=""
for i in $(seq 1 10); do
  THUMB=$(az webapp config ssl create -g "$RG" -n "$APP" --hostname "$HOST" --query thumbprint -o tsv 2>/dev/null || true)
  [ -n "$THUMB" ] && break
  THUMB=$(az webapp config ssl list -g "$RG" --query "[?subjectName=='$HOST'].thumbprint | [0]" -o tsv 2>/dev/null || true)
  [ -n "$THUMB" ] && break
  printf '.'; sleep 30
done
[ -z "$THUMB" ] && { echo "Certificate not ready yet. Run this script again in a few minutes."; exit 1; }
# Attach the certificate to the domain. (We call the Azure API directly because
# "az webapp config ssl bind" crashes on free managed certificates.)
say "Turning on HTTPS for $HOST…"
SUB_ID=$(az account show --query id -o tsv)
az rest --method put \
  --uri "https://management.azure.com/subscriptions/$SUB_ID/resourceGroups/$RG/providers/Microsoft.Web/sites/$APP/hostNameBindings/$HOST?api-version=2023-12-01" \
  --body "{\"properties\":{\"siteName\":\"$APP\",\"sslState\":\"SniEnabled\",\"thumbprint\":\"$THUMB\"}}" -o none
STATE=$(az webapp show -g "$RG" -n "$APP" --query "hostNameSslStates[?name=='$HOST'].sslState | [0]" -o tsv)
echo "HTTPS status for $HOST: $STATE"
[ "$STATE" != "SniEnabled" ] && { echo "HTTPS isn't on yet. Run this script again in a few minutes."; exit 1; }

cat <<MSG

==================== DONE ====================
Your app is now at:  https://$HOST

LAST STEP (Google sign-in): in https://console.cloud.google.com/auth/clients
open "Card Shop HQ web" → Authorized JavaScript origins → Add URI:
  https://$HOST
→ Save. (Keep the azurewebsites.net one too.) Wait ~5 minutes, then sign in.
MSG
