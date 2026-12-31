# Modul 1 på serveren

Forudsætning: serveren er hærdet som beskrevet i `CLAUDE.md` (SSH kun med nøgle og over WireGuard, firewall), og Docker med Compose er installeret.

## Første gang

1. Kopiér `compose.yml` til `/srv/app/`, og `modul1-opdater.service` og `modul1-opdater.timer` til `/etc/systemd/system/`.
2. Lav `/srv/app/.env` ud fra `.env.example` i repoet, og kør `chmod 600 /srv/app/.env`.
   - `MODE=skygge` ved første start, derefter `test`. `START_FRA` er dagen for starten.
   - `POSTGRES_PASSWORD` laves med `openssl rand -hex 24`.
   - Nøgler og tokens kopieres direkte mellem maskinerne, fx med `scp`. Aldrig gennem git eller en chat.
   - Minuba-tokenet må kun bruges ét sted. Tag det nyeste, og stop med at bruge det på pc'en.
   - `ALARM_URL` er adressen på et check hos Healthchecks.io med periode 15 minutter og frist 1 time.
3. Log ind på ghcr.io som root med et klassisk GitHub-token, der kun har `read:packages`: `sudo docker login ghcr.io -u <GitHub-navn>`.
4. Start: `cd /srv/app && sudo docker compose up -d`
5. Slå automatisk opdatering til: `sudo systemctl enable --now modul1-opdater.timer`

6. Kopiér `backup.sh` til `/srv/app/` og `modul1-backup.service` og `.timer` til `/etc/systemd/system/`, og slå kopien til: `sudo systemctl enable --now modul1-backup.timer`

## Backup

Hver nat kl. 01.30 UTC gemmes databasen, tokens, eksempler og opsætning i `/srv/backup` i 14 dage. Hostinger tager en kopi af hele serveren hver uge. Koden ligger på GitHub og sagerne i Minuba. Går serveren tabt, logges der ind igen, og appen startes med en ny `START_FRA`. En kopi uden for Hostinger er derfor valgfri i modul 1.

Gendan databasen: stop workeren (`sudo docker compose stop worker`), og kør
`sudo docker compose exec -T db pg_restore -U modul1 -d modul1 --clean --if-exists < /srv/backup/<tidspunkt>/modul1.dump`. Start den igen med `sudo docker compose up -d`.

## Hverdag

| Opgave | Kommando i `/srv/app` |
| --- | --- |
| Se loggen | `sudo docker compose logs -f --tail 100 worker` |
| Antal mails pr. vej | `sudo docker compose exec worker node dist/worker/main.js --maal` |
| Skift tilstand | Ret `MODE` i `.env`, og kør `sudo docker compose up -d` |
| Tilbage til en gammel version | Sæt `APP_TAG=sha-<commit>` i `.env`, og kør `sudo docker compose up -d` |
| Stop | `sudo systemctl stop modul1-opdater.timer && sudo docker compose stop worker` |

`--maal` svarer "En anden kørsel er i gang", hvis workeren arbejder imens. Prøv igen lidt efter.

Nye tokens efter et nyt login: de gemte på volumet vinder over `.env`. Slet den gamle fil først, fx `sudo docker compose exec worker rm /data/tokens/m365-refresh-token`, ret `.env`, og kør `sudo docker compose up -d`.

Ændringer i `compose.yml` hentes ikke automatisk. De skal kopieres til serveren.

`docker compose down --volumes` sletter databasen og tokens. Brug det aldrig her.
