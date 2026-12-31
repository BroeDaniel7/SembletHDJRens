#!/usr/bin/env bash
# Prøver et bygget image uden nøgler: OCR med begge sprog, PDF-tekst, database og en worker, der starter og lever videre.
set -euo pipefail
image=$1
mappe=$(mktemp -d)
cp "$(dirname "$0")/compose.yml" "$mappe"
cd "$mappe"
export COMPOSE_PROJECT_NAME=modul1-proev APP_TAG=proev
docker tag "$image" ghcr.io/broedaniel7/semblet-modul1:proev
printf '%s\n' MODE=skygge POSTGRES_PASSWORD=proev MINUBA_CLIENT_ID=x MINUBA_CLIENT_SECRET=x MINUBA_REFRESH_TOKEN=x \
  M365_TENANT_ID=x M365_CLIENT_ID=x M365_CLIENT_SECRET=x M365_REFRESH_TOKEN=x M365_MAILBOX=x@example.com > .env
trap 'docker compose down --volumes --timeout 5 >/dev/null 2>&1; rm -rf "$mappe"' EXIT

docker compose up --detach --pull missing
for _ in $(seq 40); do
  logge=$(docker compose logs --no-log-prefix worker)
  grep -q '"handling":"koersel_\(slut\|fejlede\)"' <<<"$logge" && break
  sleep 1
done
docker compose exec -T worker sh -c '
  set -e
  test "$(id -u)" != 0
  touch /data/skriv && rm /data/skriv
  pdftotext -v 2>&1 | head -1
  printf "P1\n40 40\n%s\n" "$(yes 0 | head -1600 | tr "\n" " ")" > /tmp/tom.pbm
  for sprog in dan eng; do tesseract /tmp/tom.pbm stdout --tessdata-dir "$TESSDATA_DIR" -l "$sprog" --psm 4 >/dev/null 2>&1; echo "OCR $sprog virker"; done
'
echo "$logge"
# Login med falske nøgler skal fejle, men kun som en meldt fejl. Workeren skal stadig køre og have nået databasen.
grep -q '"handling":"driftsfejl"' <<<"$logge"
grep -q '"handling":"koersel_\(slut\|fejlede\)"' <<<"$logge"
docker compose exec -T db psql -U modul1 -d modul1 -tAc 'select count(*) from mails' | grep -qx 0
[ "$(docker inspect --format '{{.RestartCount}}' "$(docker compose ps -q worker)")" = 0 ]
echo "Imaget virker"
