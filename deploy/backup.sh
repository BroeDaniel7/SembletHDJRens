#!/usr/bin/env bash
# Natlig kopi af databasen, tokens, eksempler og opsætning til /srv/backup. Køres som root i /srv/app.
# Den redder os fra fejl i databasen. Går hele serveren tabt, er der kun Hostingers ugentlige backup, til kopien også sendes til R2.
set -euo pipefail
umask 077
maal=${BACKUP_MAPPE:-/srv/backup}
mkdir -p "$maal"
ny="$maal/.ny"
rm -rf "$ny"
mkdir "$ny"

docker compose exec -T db pg_dump -U modul1 -d modul1 --format=custom > "$ny/modul1.dump"
docker compose cp --archive worker:/data "$ny/data"
cp compose.yml .env "$ny/"

# Kan kopien ikke læses, eller mangler tabellerne, skal kørslen fejle og de gamle kopier blive liggende.
docker compose exec -T db pg_restore --list < "$ny/modul1.dump" | grep "TABLE DATA public mails" > /dev/null

mv "$ny" "$maal/$(date +%Y-%m-%dT%H%M%S)"
find "$maal" -mindepth 1 -maxdepth 1 -type d -name '20*' -mtime +13 -exec rm -rf {} +
