# Semblet · modul 1: rekvisitionsmails bliver til sager i Minuba

Startfil for Claude Code. Læs den først, og hold den opdateret, når noget ændrer sig. Opdateret 31. december 2026.

Projektejer er Daniel Broe. Svar og skriv på dansk. Mere baggrund ligger i `docs/`:
- `docs/rekvisition-til-sag.md`: domæneviden. Formater, kundeliste med Minuba-id'er, udtræksskema, dubletkontrol, ordrefelter, mail efter oprettelse, Minuba-API-fakta, kanttilfælde og go-live.
- `docs/arkitektur-kvm2-fuld.md`: det fulde arkitekturdokument fra 10.-12. december. Sikkerhed, netværk, drift og backup gælder. Afsnittene om AI og agent er forældede; her gælder denne fil.
- `docs/reference/`: de midlertidige Supabase-funktioner til Minuba og Microsoft, som virker og kan bruges som opskrift.
- claude.ai-projektet "HDJKE" har de samme dokumenter plus mødereferater. Repoet er den gældende kilde for kode og teknik.

## Formål

Semblet er Daniels egen platform til håndværkere. HDJ Kloak & Entreprenør ApS (HDJ) er kunde nummer 1. Modul 1 er første del af HDJ's rensningsapp.

Boligselskaber sender rekvisitioner (rensning og spuling af afløb) til den fælles postkasse spuling@hdjke.dk. I dag opretter kontoret sagerne i Minuba (HDJ's ordresystem) manuelt og typisk 6-14 dage efter jobbet. Modul 1 skal:

1. hente nye mails i spuling@ hvert 15. minut,
2. læse rekvisitionen med faste regler,
3. kontrollere resultatet og lave dubletkontrol i Minuba,
4. oprette sagen som kladde i Minuba med rekvisitionen vedhæftet og tildele den,
5. markere mailen som læst og flytte den til mappen "Behandlet",
6. sende en besked til den tildelte (ansvarlig i Cc) fra daniel@hdjke.dk med sagsnummer og link,
7. sende alt, der ikke er sikkert, til manuel behandling med årsagen i klart sprog.

Målet er, at sagen oprettes samme dag som rekvisitionen, uden fejl og uden en dyr "kald AI på alt"-løsning.

## Arbejdsregler (skal overholdes)

- **Regler først.** Almindelig kode gør arbejdet. Claude API (Sonnet) er kun reserve, når reglerne ikke er sikre. Der bruges ingen agent i drift. Log aldrig ind på AI-chattjenester gennem en browser.
- **Minuba:** opret kun kladder (ORDER_DRAFT). Godkend aldrig, fakturér aldrig, og send aldrig mails til HDJ's kunder uden Daniels udtrykkelige ok. Under udvikling: dry-run eller testkunden "TEST Daniel Broe (API-test)" (kundenr. 487, id `1DBB9D11-CD39-4180-988B-5166219B30A9`). Spørg Daniel, før noget oprettes på en rigtig kunde. Daniel har 31. december sagt ja til testkladder på de rigtige kunder ("TEST" foran, Daniel som ansvarlig), når appen kører med `MODE=test` på serveren.
- **Tildeling:** Daniel er ansvarlig og tildelt på alle sager, indtil Daniel siger til. Derefter Henrik Berg som standard. Mails om manuel behandling går til Daniel i testperioden, senere til Jesper.
- **Persondata:** lejernavne, telefonnumre og adresser hører hjemme i Minuba, ikke i git, logs eller dokumenter. Rigtige rekvisitioner ligger kun i `fixtures/private/` (i `.gitignore`). Testfixtures i `fixtures/mail/` er anonymiserede. Loggen gemmer vej, årsag, rekv.nr. og ordrenr., ikke mailens indhold.
- **Hemmeligheder** kommer aldrig i git eller chat. De ligger i `.env` lokalt og i `/srv/app/.env` på serveren. Kodeord, der står i mails, gentages aldrig.
- **Rekvisitionen afgør kunden, ikke afsenderen** (Daniel, 23. december). Alle afsendere behandles i drift, for kundens folk kan sende fra en hvilken som helst adresse. En ukendt afsender giver kun en note på sagen.
- **Det kundespecifikke er data** (`config/tenants/<kunde>.json`), og reglerne pr. format er kode.
- **Alle tests skal bestå** (GitHub Actions), før der deployes. Et nyt format får en ny regel og en ny test med facit fra den ordre, HDJ selv har oprettet i Minuba.
- Skriv nye beslutninger og fund ind i denne fil eller i `docs/`.

## Status pr. 31. december 2026

| Trin | Indhold | Status |
| --- | --- | --- |
| 1 | Skelet, udtræksskema, læseregler for AB, FAB, SAB og Barfoed (skærmbilleder), kontroller, kunde ud fra afsender, tests | **Færdig.** 14 tests grønne (11 på anonymiserede rigtige rekvisitioner og fejltilfælde, 3 på rigtige PDF'er, der kun kører lokalt) |
| 2 | Minuba-adapter | **Færdig.** 51 tests uden netværk og en integrationstest mod testkunden, bestået 22. december |
| 3 | Microsoft Graph-adapter | **Færdig.** Testet uden netværk, og læsning, flytning og beskeder er kørt mod den rigtige postkasse 23. december |
| 4 | Claude-reserve og mail om manuel behandling | **Kode færdig**, testet uden netværk. Reserven er ikke prøvet mod den rigtige Claude: mangler API-nøgle og `npm run test:claude` |
| 5 | Worker, database, log og skyggetilstand | **Kode færdig**, testet uden netværk og mod en rigtig Postgres. Prøven 23. december (`npm run proev`) gav tre rigtige kladder på testkunden: SAB 25710, AB 25711 og FAB 25712. 25. december gav Barfoed kladde 25713 uden Claude, og en ukendt kunde blev meldt som ny uden Claude |
| 6 | Docker, CI med image til GHCR, deploy til KVM 2, flytning af tokens | **Færdig** 31. december: appen kører på serveren og opdaterer sig selv fra main. Tilstanden er `test` (Daniel, 31. december): testsager på de rigtige kunder, altid til Daniel |
| 7 | Samlet kontrol: tests, end-to-end-test, sikkerhedsgennemgang | End-to-end-testen bestod på serveren 31. december: SAB 25722, AB 25723, FAB 25724 og Barfoed 25725 med regler, BOSERA 25726 via "Indsæt i Claude", ny kunde og dublet. Ikke prøvet: mails direkte fra kunder og nye rekvisitioner, som reglerne ikke er bygget på |

Uden for koden er afklaret og testet: adgang til spuling@ via Microsoft Graph (18. december), skriveadgang til Minuba via API (1.-17. december), dubletkontrol på rigtige data (17. december) og domæneviden fra 289 rigtige rensesager.

## Kodebasen

```
config/tenants/hdj.json   kundeliste, rekv.nr.-mønstre, ordretyper med søgeord, rens/ikke-rens-ord, brugere, tildeling
src/tenant.ts             indlæser og validerer kundeopsætningen (zod)
src/mail/types.ts         MailInput og udtræksskemaet (zod), som både regler og Claude skal udfylde
src/mail/rules/ab.ts      Arbejdernes Boligforening (PDF), "Faktura skal stiles" vinder
src/mail/rules/fab.ts     FAB (PDF, kun side 1)
src/mail/rules/sab.ts     SAB (ren mailtekst fra noreply@sab.dk)
src/mail/rules/barfoed.ts Barfoed (skærmbilleder fra lejerappen, læst med OCR)
src/mail/laes.ts          lag 1: vælg regel ud fra rekvisitionens format; ukendt kunde/format giver en årsag
src/mail/kontrol.ts       lag 2: kontrollerne, årsager i klart sprog, noter, ordretypeforslag, akut, opfølgning
src/mail/kunde.ts         kunden ud fra kendetegn i fil og mailtekst, fakturamodtager og oprindelig afsender
src/mail/vurder.ts        rensesag eller ej, ordretype (agent-viden afsnit 8)
src/mail/afgoer.ts        regler først, så Claude, ellers manuel behandling
src/mail/eksempel.ts      gemmer mails, reglerne ikke klarede (persondata, aldrig i git)
src/claude/svar.ts        instruks og svarskema til Claude, og svaret gjort til et udtræk
src/claude/reserve.ts     Claude som reserve: ét kald, fast skema, ingen værktøjer
src/claude/mellemled.ts   uden API-nøgle: spørgsmålet på mail ("Indsæt i Claude") og svaret retur
src/worker/main.ts        start: tilstand fra MODE, hvert 15. minut eller én gang
src/worker/koer.ts        dispatcheren: én kørsel fra indbakke til sag, besked og fejl
src/worker/alarm.ts       livstegn til overvågningen uden for serveren
src/worker/lager.ts       hvad der er sket med hver mail, og hvilke beskeder der er sendt
src/worker/db.ts          tabellerne, Postgres eller en lokal database (PGlite)
src/mail/pdf.ts           pdftotext -layout, Tesseract (to læsninger) og billeders mål
src/oauth.ts              login med refresh-token (fælles), og hvor det nyeste token gemmes
src/fil.ts, src/miljoe.ts fælles filtype og læsning af .env
src/graph/klient.ts       kald til Microsoft Graph: nye forsøg, sider, fejl, tilstande (laes, skriv), log
src/graph/postkasse.ts    hent mails og vedhæftninger, markér læst og flyt til Behandlet
src/graph/send.ts         send mail, kun til egne domæner
src/graph/besked.ts       beskeden om en ny sag
src/graph/manuel.ts       beskeden om manuel behandling
src/minuba/token.ts       Minuba-login
src/minuba/klient.ts      læse- og skrivekald, tilstande (toer, testkunde, kladde), log
src/minuba/dublet.ts      dubletkontrol
src/minuba/adresse.ts     find eller opret arbejdsadressen
src/minuba/kunder.ts      find en kunde i Minuba, når den ikke er på kundelisten
src/minuba/sag.ts         opret kladden, kontrollér felterne, vedhæft rekvisitionen
src/minuba/brugere.ts     brugernes mailadresser
Dockerfile, deploy/       image, Compose, opdatering og opskrift til serveren
test/minuba.test.ts       adapteren mod et efterlignet Minuba og optagede svar (fixtures/minuba)
test/minuba.integration.test.ts  mod testkunde 487, kun med npm run test:minuba
test/graph.test.ts        adapteren mod et efterlignet Microsoft Graph
test/graph.integration.test.ts   mod spuling@, kun med npm run test:graph
test/reserve.test.ts      reserven og manuel behandling mod et efterlignet Claude API
test/claude.integration.test.ts  mod det rigtige Claude med anonymiserede mails, kun med npm run test:claude
test/worker.test.ts       dispatcheren mod efterlignet Graph og Minuba, også fejl og afbrydelser
test/falske.ts            de efterlignede tjenester
test/regler.test.ts       anonymiserede rigtige rekvisitioner + fejltilfælde
test/private.test.ts      rigtige PDF'er i fixtures/private (springes over, hvis mappen mangler)
```

Kommandoer: `npm ci`, `npm run check` (typecheck og tests), `npm run test:minuba` (rigtigt Minuba, kun testkunden) `npm run test:graph` (læser spuling@) og `npm run test:claude` (to kald til Claude). De tre sidste kræver nøgler i `.env`. `npm run proev` kører dispatcheren én gang i testtilstand. Kræver Node 22.12 eller nyere, `pdftotext` (poppler-utils) og `tesseract` 5 med sprogene `eng` og `dan`. `dan` skal være fra `tesseract-ocr/tessdata_best` (sæt evt. `TESSDATA_DIR`), for den i Ubuntu læser "51" som "57" på Barfoeds billeder.

Rigtige eksempler til `fixtures/private/`: Daniel har dem i sin Gmail (videresendt fra info@hdjke.dk og jesper@hdjke.dk) og i spuling@. Facit: Barfoed 51839 → ordre 25106, AB 140095 → ordre 25480, FAB 879700 → 25420, FAB 883223 → 25466, SAB R115260066 → 25318.

## Trinene i detaljer (trin 2-7)

### Trin 2: Minuba-adapter (`src/minuba/`): færdig
Sådan virker den, og det skal trin 5 vide:
- **Start:** `minubaFraMiljoe(process.env, tilstand)` giver en klient. Tilstande: `toer` (standard: læser, men skriver ikke), `testkunde` (alt lægges på testkunde 487 med "TEST" foran), `test` (rigtige kunder med "TEST" foran) og `kladde` (rigtige kunder). Skyggetilstand i workeren = `toer`.
- **Opret:** `opretSag()` laver dubletkontrol, finder eller opretter adressen, opretter kladden, læser den tilbage, kontrollerer felterne og vedhæfter rekvisitionen. Svaret er `oprettet`, `dublet` eller `toer`.
- **Fejl efter oprettelsen:** `HalvfaerdigSag` har `ordreId`. Gem det, og kald `faerdiggoerSag()` næste gang, ikke `opretSag()`.
- **Skrivekald uden svar:** `MinubaFejl` med `uvist = true`. Kladden kan være oprettet. Næste kørsel finder den som `dublet` i tilstanden ORDER_DRAFT. Er det workerens egen mail uden gemt ordrenr., skal den gøres færdig med `faerdiggoerSag()`, ellers mangler rekvisitionen.
- **Klienten kan kun oprette** adresser, ordrer og filer. Godkendelse, fakturering og sletning findes ikke i koden. Skrivekald prøves aldrig igen automatisk.
- **Log:** id'er, rekv.nr. og feltnavne. Aldrig navne, telefonnumre, adresser eller filindhold.
- **Adresse:** en af kundens adresser genbruges kun ved entydigt match, og kun hvis den ikke har en anden lejers navn eller telefon. Nye adresser oprettes uden `clientId`, så lejeren kun står på ordren og ikke i kundens adresseliste.
- **Testsager** på en rigtig kunde stopper aldrig den rigtige sag i drift, og en afvist testsag kan prøves igen.
- **Dublet:** AB og Hedelundparken deler nummerserie, så et nummer hos den ene tæller også for den anden.
- **Kontaktadresse** er fast pr. kunde i `config/tenants/hdj.json`. En kunde uden giver en fejl, før noget oprettes. Find den i `GET Client?id=` (feltet `lastUsedContactAddressId`).
- **Token:** det nyeste refresh-token gemmes i `MINUBA_TOKEN_FILE`. Trin 5 kan give `MinubaLogin` et lager i databasen. Hent tokenet fra Supabase én gang, og brug det derefter kun ét sted, for en fornyelse kan gøre det gamle ugyldigt.

- **Vedhæftede billeder** bliver komprimeret af Minuba, så størrelsen skifter (set 25. december). Kontrollen efter oprettelsen kræver kun navn og antal for billeder, men også størrelsen for PDF og tekst.
- **Link til en sag:** `ordreLink(ordreId)` giver `https://app.minuba.dk/?op=orderdetails&glist=<ordrens id>`.

Integrationstesten bestod på Daniels pc 22. december, også med zod 4 (kladde 25707 og 25708). Den dækker ét AB-eksempel; FAB, SAB og Barfoed er prøvet på testkunden med `npm run proev`.

### Trin 3: Microsoft Graph-adapter (`src/graph/`): færdig
Sådan virker den, og det skal trin 4 og 5 vide:
- **Start:** `graphFraMiljoe(process.env, tenant, tilstand)`. Tilstande: `laes` (standard: henter mails, men markerer, flytter og sender intet) og `skriv`. Skyggetilstand i workeren = `laes`.
- **Hent:** `hentMails(g, { siden, springOver })` giver mails fra indbakken én ad gangen, ældste først, med `input` til læsereglerne, `filer` til sagen og `udeladt` (vedhæftninger, der ikke kunne bruges, fx en mail i mailen). Læste mails er med, for et menneske kan have åbnet dem først. `springOver` får `internetMessageId` og skal slå op i databasen.
- **Billeder i mailteksten** under 20 KB, eller hvor den korteste side er under 250 pixels, regnes for logoer og springes over. Andre billeder læses med OCR.
- **Færdig med en mail:** `markerBehandlet(g, internetMessageId)` kan kaldes igen efter en fejl. Den slår mailen op på `internetMessageId`, fordi Graph-id'et skifter.
- **Besked:** `sendMail(g, nySagMail({...}))`. Adresserne findes med `brugerMail()` fra Minuba-adapteren. Der kan kun sendes til kundens egne domæner (`egneDomaener`), så en mail aldrig kan ende hos et boligselskab.
- **Send aldrig igen automatisk** efter `GraphFejl` med `uvist = true`: mailen kan være sendt. Gem tidspunktet pr. ordre.
- **Filer over ca. 2,9 MB i alt** kan ikke vedhæftes beskeden. De nævnes i mailen og ligger på sagen i Minuba.
- **`LoginFejl` med `kraeverLogin = true`:** et nyt forsøg hjælper ikke. Send Daniel en fejlmail ad en anden vej end Graph, for den virker ikke uden login.
- **Token:** gælder 90 dage og fornys ved brug. Det gamle bliver ikke ugyldigt, så Supabase kan bruge sit eget imens.
- **Log:** handling, modtagere, `internetMessageId` og ordrenr. Aldrig emne eller indhold.

Test: `npm run test:graph` læser kun. `npm run test:graph:send` sender desuden én testmail til daniel@hdjke.dk.

Læsetesten bestod på Daniels pc 23. december: AB 140095 i Behandlet blev læst og godkendt af kontrollerne, når den blev behandlet som videresendt fra HDJ. FAB og SAB er prøvet gennem den rigtige postkasse samme dag med `npm run proev`.

Baggrund:
- App-registrering "HDJ Spuling Agent (pilot)" i HDJ's Entra: client id `ac114eb0-691d-4ed4-ad5f-5e97c8563683`, tenant `6cb996ab-5248-411d-b5b7-3c71005fc448`. Delegerede rettigheder User.Read, offline_access, Mail.ReadWrite.Shared, Mail.Send. Administratorgodkendt af Techno-Design 17. december.
- Logger ind som daniel@hdjke.dk, som har fuld adgang til den fælles postkasse spuling@hdjke.dk. Daniel har ikke administratorrettigheder i HDJ's M365.
- Token: `POST https://login.microsoftonline.com/<tenant>/oauth2/v2.0/token` med `grant_type=refresh_token`, `client_id`, `client_secret` og scope `offline_access User.Read Mail.ReadWrite.Shared Mail.Send`. Gem det nye refresh-token. Fejler fornyelsen, skal Daniel have en fejlmail; han logger så ind igen via login-flowet.
- Nye mails: `GET /users/spuling@hdjke.dk/mailFolders/inbox/messages` (eller delta-forespørgsel). Vedhæftninger: `GET .../messages/{id}/attachments`.
- **Mailens Graph-id skifter, når den flyttes.** Brug `internetMessageId` som nøgle for "behandles kun én gang".
- Markér læst: `PATCH /users/spuling@hdjke.dk/messages/{id}` med `{"isRead": true}`. Flyt: `POST .../messages/{id}/move` med `destinationId` = id'et på "Behandlet" i roden af postkassen. Der findes en anden "Behandlet" under Deleted Items, så slå op i roden og gem id'et.
- Send: `POST /me/sendMail` (fra daniel@). Til den tildelte, ansvarlig i Cc, én mail hvis samme person. Emne "Ny rensesag <ordrenr.>: <arbejdsadresse> – <kort opgave>", "AKUT: " foran ved akutte sager. Én gang pr. ordre.
- Mails i tvivl bliver ulæste i indbakken. Alt testet 18. december (se `docs/reference/supabase-m365-api.ts`).
- Login-flowet (authorization code) ligger midlertidigt i Supabase (`docs/reference/supabase-m365-auth.ts`) med redirect `https://vvgcutowvwwyswagznjk.supabase.co/functions/v1/m365-auth`. Når appen får et domæne, flyttes redirect-adressen i Entra til appen.

### Trin 4: Claude-reserve og manuel behandling: kode færdig
Sådan virker den, og det skal trin 5 vide:
- **Afgørelsen:** `afgoer(mail, tenant, svar)` er ren kode uden netværk. Vejene er `regel` og `claude` (opret sagen), `spoerg_claude` (Claude er ikke spurgt endnu) og `manuel`, `ikke_rens` og `ny_kunde` (send `manuelMail()`, opret intet).
- **Kunden findes i denne rækkefølge** (`kundeFraIndhold()`): kendetegn i de vedhæftede filers tekst, så i emne og mailtekst, og til sidst afsenderen. `kendetegn` står pr. kunde i kundeopsætningen. Peger et trin på flere kunder, spørges Claude. Hos AB afgør "Faktura skal stiles" kunden, og en modtager, der ikke er på listen, bliver ikke til AB. Siger kun mailteksten eller afsenderen noget, skal navnet, Claude har læst, passe med kunden.
- **Emnet** må mangle rekv.nr., men ikke have et andet af kundens numre.
- **Ukendt kunde slås op i Minuba, før Claude spørges** (Daniel, 23. december). `kunderITekst()` ser, om en af Minubas kunder er nævnt i mailen. Er ingen det, spørges Claude ikke, og `nyKundeTil` får besked om en ny kunde (eller `manuelBehandlingTil`, når det ikke ses, at det er en rensesag). Foreninger og firmaer tæller overalt i teksten, andre navne kun som afsender eller alene på en linje, for de kan være lejere. En PDF uden tekst går altid til Claude. Svaghed: en gammel kunde, der staves anderledes end i Minuba, meldes som ny.
- **Har reglerne læst fakturamodtageren** (AB), slås det navn op direkte, og Claude spørges ikke.
- **Er kunden nævnt**, læser Claude resten, og navnet slås op igen, for HDJ har gamle kunder, som ikke er på appens liste. Claude læser navnet, og `findKunde()` søger efter præcis det navn (uden A/S og lignende). Ét match: kladden oprettes på kunden med en note om at kontrollere den, og `nyKundeTil` får kopi. Hedder flere det samme, afgør kundens mailadresse i Minuba det. Et personnavn fra en privat mailadresse (Gmail) er ikke nok: kundens mail eller adresse i Minuba skal også passe. Står den fundne kunde på listen, skal rekv.nr. passe til dens mønster.
- **Uden rekv.nr.** (kun kunder uden for listen): har kunden en ordre på samme adresse fra de sidste 14 dage, går mailen til manuel behandling, ellers oprettes sagen.
- **Ny kunde, som Minuba ikke kender entydigt:** er alt andet i orden, får `nyKundeTil` en mail om at godkende kunden. Ligner navnet en kunde på listen, står det i mailen. Appen opretter aldrig selv en kunde i Minuba. Når kunden er oprettet i Minuba eller står i kundeopsætningen, opretter dispatcheren selv sagen, hvis mailen stadig ligger i indbakken. Efter 30 dage opgives den.
- **Rensesag eller ej:** søgeordene og Claude skal være enige. Kender søgeordene ikke opgaven, afgør Claude det.
- **"Indsæt i Claude" (kun til test):** uden API-nøgle sendes spørgsmålet til `claudeViaMail` (Daniel) med emnet "Indsæt i Claude [nummer]". Daniel sætter det ind i Claude og svarer på mailen. Svaret går til spuling@, tages kun imod fra Daniels adresse og går gennem samme skema og kontroller som API'et. Fjern `claudeViaMail` fra kundeopsætningen, før modulet går i drift.
- **Afbryder:** `claudeReserve` i kundeopsætningen. En tom `ANTHROPIC_API_KEY` slår den også fra. Loftet på 10 dollars sættes i Claude Console; koden har ikke sit eget. Over loftet går mailen til manuel behandling.
- **Claude afgør ikke kunden alene.** Koden finder den ud fra kendetegn eller et navneopslag i Minuba. Tvivl, flere sager i samme mail, eller en adresse eller telefon, der ikke kan genfindes i teksten, giver manuel behandling. Er der filer uden tekst (billeder), kan det sidste ikke kontrolleres.
- **Flere PDF'er** fra AB eller FAB læses ikke af reglerne, for de læser kun én, og den anden sag ville blive glemt.
- **FAB's nummer** under HDJ's adresse (fx 1-108-32) har ingen overskrift på rekvisitionen. Appen kalder det derfor ikke lejemål (Daniel, 31. december), men skriver det som en note sammen med afdelingen fra "Vedr.". Kontoret har på ældre ordrer kaldt den slags numre "Leje nr".
- **Barfoed** sender rekv.nr. i mailteksten og resten på skærmbilleder fra lejerappen. Et forkert læst husnummer opdages ikke af nogen, så hvert billede læses to gange (dansk og engelsk model), og alle tal skal være ens. Ellers, og ved flere opgaver, en afskåret beskrivelse eller en anden adresse i emnet, går mailen til Claude. Reglen bygger på ét eksempel.
- **OCR-tekst modbeviser aldrig Claudes svar** (`kanSoeges()`), for den er for usikker.
- **Sager læst af Claude** har en note om at sammenligne med rekvisitionen.
- **Eksempler:** `gemEksempel(EKSEMPEL_MAPPE, mail, afgoerelse)` for vejene `claude`, `manuel` og `ikke_rens`. Sletning efter en fast frist er ikke lavet endnu.
- **Log:** `internetMessageId`, model, tokens og fejlkode. Aldrig indhold.

Test: `npm run test:claude` sender to anonymiserede mails til Claude og sammenligner svaret med reglernes.

Beslutninger bag:
- Kun når reglerne ikke er sikre: ét kald pr. mail til `claude-sonnet-5-5`, uden værktøjer, kort instruks, svar i udtræksskemaet (`src/mail/types.ts`) som JSON. PDF og billeder sendes direkte, så OCR ikke er nødvendig her. Kald må køre samtidig.
- Svaret skal bestå de samme kontroller (`kontroller()`).
- Afbryder og loft: kan slås fra i opsætningen. Loft 10 dollars om måneden i Claude Console (skøn 2,50-4,50 dollars). Er Claude nede eller over loftet, går mailen til manuel behandling.
- Manuel behandling: opret intet, lad mailen være ulæst, send én mail pr. rekvisition med årsagen fra `kontrol.fejl` og rekvisitionen vedhæftet. "Ikke en rensesag" får samme slags mail. Dublet: log og stop.
- Mails, der endte hos Claude eller som manuelle, gemmes som næste eksempler i en privat mappe (persondata).

### Trin 5: Worker og database: kode færdig
Sådan virker den:
- **Tilstande (`MODE`):** `skygge` (ændrer og sender intet), `test` (som i drift, og sagen lægges på den rigtige kunde, men med "TEST" foran overskriften, og beskederne til Daniel begynder med "TEST:". Kundernes egne mails bliver liggende ulæste i indbakken, for kontoret skal stadig oprette den rigtige sag. Mails fra `testAfsendere` og `TEST_AFSENDERE` flyttes til Behandlet. Er en rekvisition fra dem allerede oprettet af kontoret, laves testsagen alligevel, og beskeden siger, at den i drift var en dublet. Anden gang bliver den en dublet, og Daniel får besked. `npm run proev` tager kun mails fra dem og bruger testkunden) og `kladde` (rigtige kunder). `drift` findes ikke endnu.
- **Rækkefølge:** opret kladden, send besked, flyt til Behandlet. Hvert trin gemmes, så en afbrudt kørsel fortsætter samme sted uden dobbeltsager og dobbeltbeskeder. En dublet flyttes også til Behandlet.
- **Mail uden filer** (fx SAB): mailteksten vedhæftes sagen som `rekvisition.txt`. Prøvet mod det rigtige Minuba 31. december.
- **Fejl:** Daniel får højst én mail om samme fejl i døgnet. Efter 8 forsøg (2 timer) får et menneske mailen med besked om, hvorvidt der kan ligge en kladde. Afviser Microsoft login, eller kører appen i skygge, kan den ikke sende fejlmails. Så udebliver livstegnet til `ALARM_URL`, og overvågningen giver besked.
- **Lejerdata i databasen:** kun Claudes svar, mens en sag venter. Det slettes, når sagen er færdig, og senest efter 30 dage. Årsagen gemmes uden citater fra mailen.
- **Database:** `DATABASE_URL` til Postgres. Tom giver en lokal database i `.data/`. Kun én kørsel ad gangen (lås i databasen).
- **Mål:** `npm run worker -- --maal` viser antal mails pr. vej.

Beslutninger bag:
- Kørsel hvert 15. minut. Tilstande: `skygge` (læser og logger, hvad den ville gøre; ændrer intet), `kladde` (opretter kladder), senere `drift`. Start i skygge.
- Postgres-tabel med én række pr. mail: internetMessageId, modtaget, kunde, rekv.nr., vej (regel, claude, manuel, dublet, ikke_rens), årsag, ordrenr., tidspunkt for besked. Ingen lejerdata.
- Idempotent: en mail behandles én gang, en besked sendes én gang pr. ordre, et nyt forsøg efter fejl må ikke give dobbeltsager.
- Fejl (token udløbet, Minuba nede) giver én fejlmail til Daniel. HDJ falder tilbage på papir.
- Mål: andel klaret med regler, med Claude og manuelt, og antal fejl.

### Forslag: brugerflade til sagsopretteren (ikke besluttet)
Daniel har 23. december bedt om en vurdering af en side, hvor Daniel og Jesper kan melde nye kunder med eksempel, så reglerne udvides og Claude bruges mindre. Vurdering: god idé, men efter skyggedriften, for den viser, hvilke kunder og formater der mangler, og siden kræver domæne og login.
1. **Kunder som data:** godkend en ny kunde, afsendere, nummermønster og søgeord direkte i appen. Kundelisten flyttes fra JSON til databasen. Det løser de fleste nye kunder.
2. **Nye formater:** upload et eksempel, og ret felterne til det rigtige. Claude foreslår en regel, som prøves mod alle gemte eksempler. Regler er kode og går gennem tests og godkendelse, ikke direkte i drift.

### Trin 6: Docker, CI og deploy: færdig
Opskriften til serveren står i `deploy/README.md`. Sådan virker det:
- **Image** (`Dockerfile`): Ubuntu 24.04, fordi Barfoed-reglen er prøvet med dens Tesseract (5.3.4). `dan` hentes fra tessdata_best med kontrol af filens checksum. Kører som en bruger uden rettigheder.
- **Compose** (`deploy/compose.yml`): worker og Postgres 17. Ingen porte udgives, og databasen har ingen vej til internettet. Tokens og eksempler ligger på volumet `data`.
- **CI:** imaget bygges og prøves (`deploy/proev-image.sh`) på hver pull request, når testene består. Det udgives kun fra main, som `main` og `sha-<commit>`.
- **Opdatering:** serveren ser selv efter en ny version hvert 10. minut (systemd-timer). En merge til main går altså i drift af sig selv. Tilbage til en gammel version: `APP_TAG=sha-<commit>` i `.env`.
- **Alarm:** efter hver kørsel kalder appen `ALARM_URL`. Kaldet udebliver, når appen er nede, eller når der er en fejl, Daniel ikke har fået en mail om (afvist login, eller fejl i skygge). Overvågningen uden for serveren giver så besked. Tænkt til Healthchecks.io (gratis op til 20 job); Daniel skal oprette kontoen.
- **GHCR** kræver et klassisk GitHub-token med kun `read:packages` på serveren.
- **Tokens** kopieres direkte til serverens `.env`, aldrig gennem git eller chat. Minuba-tokenet må kun bruges ét sted ad gangen, så prøver på pc'en og arkivfunktionen i Supabase skal have deres eget login eller stoppe.

### Trin 7: Kontrol
- Alle tests grønne. Kørsel i testtilstand mod spuling@ i 1-2 uger, sammenlignet med det, kontoret opretter. Gennemgang af hemmeligheder, logs og adgang.

## Integrationer og konti

| Tjeneste | Hvad | Status |
| --- | --- | --- |
| Minuba (HDJ) | REST API med OAuth2, Daniels admin-bruger (scope Administrator). Skrivninger vises som Daniel Broe, filer som "HDJKE API" | Virker via Supabase. Client secret har stået i en chat, så skift den, når den flyttes |
| Microsoft 365 (HDJ) | Graph, delegeret som daniel@hdjke.dk, postkasse spuling@hdjke.dk | Virker via Supabase, testet 18. december |
| Claude API | Sonnet som reserve, egen Console-organisation, loft 10 dollars om måneden | API-nøgle er ikke oprettet endnu |
| Supabase "Minuba API" (`vvgcutowvwwyswagznjk`, eu-west-1, gratis plan) | Kun test og Minuba-arkivet. Funktioner: `minuba-api-get`, `minuba-api-write` (hvidliste og log i `minuba_write_log`), `m365-auth`, `m365-api`. SQL: `select public.minuba_call('<funktion>', '<json>'::jsonb)`, svar i `net._http_response` | Bruges ikke i drift. Gratis plan har 5 GB udgående trafik om måneden |
| GitHub | Repo `BroeDaniel7/SembletHDJRens` (privat) | Oprettet 22. december |

Kontakter (roller): Jesper Nielsen er direktør hos HDJ og får tvivlssager. Henrik Berg er hovedansvarlig for rensesager. Mette Nielsen er på kontoret. Techno-Design (Bo Christensen) er HDJ's IT-leverandør og administrator af M365.

## Hostinger KVM 2: server og sikkerhed

Status 31. december: serveren er sat op, og modul 1 kører i testtilstand. Domænet er ikke købt. Fuld beskrivelse af planen: `docs/arkitektur-kvm2-fuld.md`.

**Sådan står den nu:**
- Adgang: `ssh deploy@10.66.0.1` gennem WireGuard-tunnelen "semblet" på Daniels pc (server 10.66.0.1, pc 10.66.0.2). Port 22 er lukket for internettet både i Hostingers firewall ("semblet-kun-wireguard") og i UFW. Adgangskoder er slået fra, og root kan kun logge ind med nøgle.
- `/srv/app` har `compose.yml` og `.env`. Timeren `modul1-opdater` er slået til.
- Minuba-tokenet bruges nu af serveren. Kør ikke `npm run proev` eller `npm run test:minuba` på pc'en med det gamle token.
- Backup: `deploy/backup.sh` hver nat til `/srv/backup` (14 dage) og Hostingers ugentlige kopi af hele serveren.
- **Mangler:** CrowdSec (ingen pakkekilde til Ubuntu 26.04 endnu), adgangssætning på SSH-nøglen, prøve af nødadgangen i hPanel og Ansible-opskrift til at bygge serveren igen.

- **Server:** Hostinger KVM 2, 2 vCPU, 8 GB RAM, 100 GB NVMe, datacenter i Tyskland. Ubuntu 26.04 LTS uden kontrolpanel. Intet grafikkort, så ingen lokal sprogmodel.
- **Adgang:** SSH kun med nøgle og kun over WireGuard. Brugeren `deploy` med `sudo`. Root-login og adgangskoder slået fra. Claude Code kører på Daniels pc og arbejder på serveren over WireGuard; ingen AI-værktøjer eller nøgler på selve serveren.
- **Netværk:** Eneste åbne port udefra er WireGuard (UDP 51820), både i Hostingers firewall (hPanel) og i UFW. Brugere når appen gennem Cloudflare Tunnel (`cloudflared` kalder ud). Docker går uden om UFW for udgivne porte, så ingen container udgiver porte mod internettet; interne porte bindes til `127.0.0.1` eller Dockers egne netværk.
- **Hærdning:** UFW, CrowdSec, unattended-upgrades, Lynis, ClamAV kun til bilag, Monarx valgfri. Alt gratis eller open source.
- **Nødadgang:** Hostingers browserkonsol i hPanel, beskyttet af kontoens totrinsbekræftelse.
- **Hemmeligheder:** `/srv/app/.env` med rettighed 600 og ejet af `deploy`: `MINUBA_CLIENT_ID`, `MINUBA_CLIENT_SECRET`, Minuba-refresh-token, `M365_CLIENT_SECRET`, Microsoft-refresh-token, `ANTHROPIC_API_KEY`, databasens kodeord. GHCR-token kun med læseret til pakker.
- **Udgående trafik** for modul 1: login.microsoftonline.com, graph.microsoft.com, auth.minuba.dk, app.minuba.dk, api.anthropic.com, ghcr.io (og dens lager pkg-containers.githubusercontent.com), registry-1.docker.io til Postgres og overvågningens adresse.
- **Database:** PostgreSQL i Docker, egen database og bruger til modul 1. Kunde-id og rækkesikkerhed, når der kommer flere kunder.
- **Backup** (planen for hele platformen, ikke et krav til modul 1): pgBackRest med WAL-arkivering og Restic til Cloudflare R2 (gratis op til 10 GB) og en kopi på Daniels pc. Mål: højst 5 minutters datatab og genopretning på en ny server inden for 4 timer.
- **Genopbygning:** server, containere og konfiguration beskrives i git (Ansible og Compose), så serveren kan bygges forfra.
- **Betaling:** kun KVM 2 og Claude-abonnementet (Pro). Undtagelser: domænet og Claude API-reserven.

## Domæne

Platformens navn bliver Semblet; Daniel vil have semblet.com (21. december). Det er ledigt. Hostingers gratis domæne dækker ikke .com (0,01 dollar første år, derefter 19,99 dollars om året), og de gratis endelser er dyre efter første år. Anbefaling: køb semblet.com hos Cloudflare Registrar til kostpris (ca. 10,50 dollars om året), da Cloudflare alligevel bruges til DNS og tunnel. **Ikke købt endnu.** Workeren i modul 1 kalder kun ud og behøver ikke domæne. Domænet skal være på plads, før appen får en brugerflade og passkeys, fordi passkeys og installerede webapps er bundet til domænet.

## Åbne punkter

**Før drift** (Daniel, 31. december: kun de to første må være tilbage efter end-to-end-testen):
1. Claude API-nøgle, og `claudeViaMail` fjernes.
2. De rigtige personer, tidligst efter demoen 8. januar (Daniel, 31. december). Henrik bliver ansvarlig og udførende og flytter selv sagen fra kladde til i gang. Mails om tvivl og nye kunder går til Jesper, og Daniel er altid Cc på Jespers mails (`kopiTil` under `brugere`). Indtil da går alt til Daniel. I `config/tenants/hdj.json`: `tildeling`, `manuelBehandlingTil` og `nyKundeTil`.
3. Skift til `MODE=kladde`. Sæt `START_FRA` til dagen, og ryd indbakken for mails, kontoret allerede har klaret.

- **Rekvisitionerne kommer ikke i spuling@ endnu.** Kontoret sørger for det og for at holde øje med postkassen (Daniel, 31. december). 31. december lå der kun prøvemails. De ser ud til at gå til info@ og Jesper. Testen viser intet, før nye rekvisitioner også kommer til spuling@. Daniel har 31. december valgt, at HDJ beder kunderne skrive direkte til spuling@. I testtilstand er sagerne kun testkladder, så kontoret skal selv oprette de rigtige sager fra spuling@ imens.
- Ordrens overskrift er arbejdsadressen, til andet er aftalt. Måske senere adresse og oprettelsesdato (Daniel, 31. december).
- Minuba sender ikke noget til kunden, når en sag godkendes (oplyst af Daniel 31. december). Appen godkender stadig ikke selv.
- Barfoed-reglen bygger på ét eksempel. Få 2-3 mails mere.
- Formater, der ikke er set endnu: BOSERA og Odense Boligselskab. Jesper sender flere eksempler.
- Claude-reserven sender lejernes navn, telefon og adresse til Anthropic. HDJ er ok med det (Daniel, 23. december). Med API-nøglen er databehandleraftalen en del af Anthropics erhvervsvilkår. Den dækker ikke et privat Pro-abonnement, så rigtige lejerdata skal ikke sættes ind der.
- **Eksempler** med lejerdata i `EKSEMPEL_MAPPE` bruges, når Daniel med mellemrum udvider reglerne, og slettes, når reglerne er opdateret (Daniel, 31. december).
- Appen bliver ved med at bruge Daniels login til Microsoft og Minuba. Det bruges kun til appen (Daniel, 31. december).
- Gratisplanen i Supabase pauser projekter ved inaktivitet. Ikke et problem, når driften er flyttet.
