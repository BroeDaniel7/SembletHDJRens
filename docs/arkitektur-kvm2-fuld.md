> Eksport af Claude-dokumentet "Håndværker-SaaS – selvhostet arkitektur på KVM 2" (https://claude.ai/artifact/Lp32m6qZswdS8zRy2mYXmZ) pr. 22. december 2026.
> Dokumentet er fra 10.-12. december. **Om brug af AI og om modul 1 gælder `docs/arkitektur-beslutninger.md` (nyere).** Sikkerhed, netværk, drift og backup herunder gælder stadig.

# Håndværker-SaaS – selvhostet arkitektur på KVM 2

2026-12-10 · Daniel Broe

## Overblik

Hele platformen kører i Docker på én Hostinger KVM 2 i et EU-datacenter: appen, Postgres, jobkøen og agenterne. Tale til tekst og sprogmodellen er eksterne tjenester, fordi en VPS uden grafikkort ikke kan køre en god nok dansk model. Platformen er bygget til flere kunder fra dag ét, og HDJ er kunde nummer 1. Arkitekturen er låst pr. 11. december 2026, og ændringer aftales, før de skrives ind.

- Webtrafik kommer kun ind gennem Cloudflare, og administration sker kun over WireGuard.
- Server, containere og konfiguration ligger i git, så serveren kan bygges op igen fra bunden.
- En talebesked gemmes som job, før den behandles, og data sikkerhedskopieres løbende til et sted uden for serveren.
- Hver kunde, bruger, databaserolle og agent har kun adgang til det, den skal bruge.
- Containere genstarter af sig selv, fejlede job prøves igen, og alarmer går kun af, når et menneske skal handle.

| Mål | Værdi |
| --- | --- |
| Oppetid | 99,5 % pr. måned (højst ca. 3,6 timer nede) |
| Maksimalt datatab ved nedbrud | 5 minutter |
| Genopretning på en ny server | 4 timer |
| Fra talebesked til kvittering | Under 2 minutter for en besked på 3 minutter |

- Server: Hostinger KVM 2 med 2 vCPU, 8 GB RAM og 100 GB NVMe i et EU-datacenter.
- Sprog: TypeScript i hele stakken.
- Database: PostgreSQL, ikke selvhostet Supabase.
- Sprogmodel: Claude via Agent SDK på serveren, med en API-nøgle fra den Console-organisation, der er koblet til Max-planen.
- Betalinger: Kun KVM 2 og Claude-abonnementet. Pro rækker, mens dispatcheren bygges. Når agenten skal i drift, skal det være Max eller højere, fordi Pro ikke giver API-credits. Alt andet er gratis eller open source. Den eneste lille ekstra udgift er domænet.
- Drift: Claude Code sætter serveren op og driver den som brugeren  med  over WireGuard.
- Ejerskab: Platformen er Daniels. HDJ er kunde.

## Arkitektur

Agent-workeren er den eneste del, der kalder AI og Minuba, og den henter sine opgaver fra jobkøen i Postgres. Containeren , der scanner bilag, er udeladt af tegningen.

## Frontend og domæne

Slutbrugerne møder platformen på : én webapp, der kan installeres på telefonens hjemmeskærm, og som senere pakkes som app til iPhone og Android. Den kører i containeren App bag Caddy og Cloudflare.

| Brugerflade | Hvem | Indhold |
| --- | --- | --- |
| Mobil webapp | Montører | Moduler som Rensning, en stor optageknap, kvittering og bekræftelse. Gemmer optagelser på telefonen, når der ikke er dækning. |
| Webapp på computer | Kontor og kundeadmin | Sager, fakturering, debitorer, brugere og indstillinger |
| Admin | Dig | Kunder, forbrug og fejlede job. Kan kun nås over WireGuard. |
| App til iPhone og Android (senere) | Montører | Samme kode pakket med Capacitor. Giver optagelse med slukket skærm, mere pålidelig push og Siri-genvej. |

Next.js med React, en manifest-fil og en service worker, så webappen kan installeres og virke uden net. Store knapper, der kan bruges med arbejdshandsker. Push sendes som web push. På iPhone kræver det, at webappen er lagt på hjemmeskærmen.

| Adresse | Bruges til |
| --- | --- |
|  | Salgsside for platformen, som statisk side hos Cloudflare, adskilt fra appen |
|  | Appen for alle kunder. Kunden findes ud fra brugerens login. |
|  | Testmiljøet |
| Kundens eget domæne, fx | Senere, peget på platformen via Cloudflare |

Domænenavnet er ikke valgt endnu.

## Server og netværk

Serveren står i Hostingers datacenter i Tyskland og har kun én åben port: WireGuard til administration. Brugerne når appen gennem en Cloudflare Tunnel. Alle værktøjer i dette afsnit er gratis.

Hostingers VPS-planer kan placeres i Frankrig, Tyskland, Litauen og Storbritannien (). Vælg Tyskland: det er i EU og tæt på Danmark. Storbritannien er ikke i EU.

- Står for DNS, DDoS-beskyttelse og regler mod kendte angreb, og skjuler serverens IP-adresse. En -container på serveren åbner selv forbindelsen ud til Cloudflare, så webtrafik ikke kræver en åben port. Cloudflare dekrypterer trafikken og skal derfor stå på listen over underleverandører.
- Afviser al indgående trafik undtagen WireGuard på UDP-port 51820.
- Afviser alt indgående undtagen WireGuard, og administration sker kun på WireGuard-netværket. Docker går uden om UFW for porte, der udgives fra en container (). Derfor udgiver ingen container porte mod internettet, og interne porte bindes til  eller holdes inde på Dockers egne netværk.
- Indbygget i Linux, gratis og uden konto hos nogen. SSH, databaseværktøjer og dashboards kan kun nås fra dine egne enheder med en WireGuard-nøgle. WireGuard svarer ikke på pakker uden gyldig nøgle, så porten ser lukket ud for scannere. Tailscale er fravalgt, fordi den gratis plan kun må bruges til ikke-kommercielle formål (se Kilder).
- Hostingers browserkonsol i hPanel virker, selv hvis WireGuard eller SSH fejler. Den er beskyttet af Hostinger-kontoens totrinsbekræftelse.

| Docker-netværk | Hvem er på | Internetadgang |
| --- | --- | --- |
|  | cloudflared, Caddy | Kun cloudflared ud til Cloudflare |
|  | Caddy, app | Nej |
|  | App, workers, Postgres | Nej (internt netværk) |
|  | Workers, browser-robot | Kun udgående til Anthropic, Minuba og web push |

Postgres sidder kun på  og kan aldrig nås udefra. Senere kan udgående trafik fra workers låses til en liste af tilladte adresser via en proxy.

Vælg platformens domæne, og lad Cloudflare stå for DNS. KVM 2 giver et gratis .cloud-domæne det første år, ellers koster et .dk eller .com cirka 100 kr. om året. Appen kører på , og kunderne adskilles i appen, ikke i domænet. Egne domæner til kunder kan komme senere.

## Hærdning af serveren

Vennens liste er et godt udgangspunkt. Seks punkter tages med, som de er, og tre tilpasses, fordi serveren kun har én åben port og kun kører containere.

| Værktøj | Vurdering | Sådan bruges det |
| --- | --- | --- |
| SSH kun med nøgle | Ja | Ed25519-nøgle med adgangskode. Ingen login med password og ingen root-login. SSH lytter kun på WireGuard-adressen. |
| OpenSSH | Ja | Kun brugeren  må logge ind, højst 3 forsøg pr. forbindelse, kun moderne krypteringsalgoritmer. |
| UFW / nftables | Ja | Afviser alt indgående undtagen WireGuard. Dockers forbigåelse af UFW håndteres som beskrevet under Server og netværk. |
| unattended-upgrades | Ja | Kun sikkerhedsopdateringer. Kræver en opdatering genstart, sker det kl. 04, og containerne starter selv igen. |
| Lynis | Ja | Kører automatisk hver måned. Claude Code retter fundene og kører Lynis igen. |
| Restic | Ja | Krypteret backup af filer og konfiguration til et lager uden for serveren. Databasen sikres med WAL-arkivering, se Backup og gendannelse. |
| CrowdSec + firewall-bouncer | Tilpasses | Med kun WireGuard åben har firewall-bounceren næsten intet at blokere. CrowdSec læser i stedet Caddys logs med brugerens rigtige IP fra Cloudflare og blokerer via en bouncer i Caddy eller i Cloudflare. |
| ClamAV / FreshClam | Tilpasses | Bruges ikke til at scanne hele serveren, fordi det giver lidt på en server, der kun kører containere. En -container scanner i stedet PDF'er og vedhæftninger, før de behandles. |
| Monarx | Valgfri | Hostingers scanner finder gratis skadelig kode, men automatisk oprydning kræver en betalt licens (). Den er lavet til websitefiler som PHP og giver lidt på en server, der kun kører containere. |

- Root er låst. Al administration sker som , og  logges.
- Hvert SSH-login og hver brug af  sender en notifikation til din telefon.
- holder uret præcist. Det kræves af logins, tokens og logs.
- En swapfil på 4 GB fungerer som sikkerhedsnet, hvis RAM løber fuld.
- Netværks- og kerneindstillinger strammes efter Lynis' anbefalinger.
- Kun de pakker, platformen skal bruge, installeres. Alt andet kører i containere.

## Containere og hemmeligheder

Alle tjenester kører som containere med faste versioner, uden root-rettigheder og med et loft over RAM og CPU. Hemmeligheder ligger aldrig i klartekst i git.

- Images bygges på serveren ved deploy, så der ikke kræves et betalt register, og hænges op på deres præcise digest, ikke på . Trivy scanner dem for kendte sårbarheder før deploy.
- Basen er minimal (slim eller distroless), så der er færre programmer at angribe.
- Hver container kører som en almindelig bruger med skrivebeskyttet filsystem,  og alle ekstra rettigheder slået fra.
- Hver container har et loft over RAM og CPU, så en agent, der løber løbsk, ikke kan kvæle databasen.
- Alle containere har et sundhedstjek og genstarter automatisk. Docker kører med , så containerne overlever en genstart af Docker selv.
- Logs roteres ved 10 MB og højst 5 filer pr. container. En fuld disk er en af de mest almindelige årsager til nedbrud.
- Ingen container får Docker-socket'en monteret, fordi det svarer til root på serveren. Derfor heller ingen værktøjer, der opdaterer containere automatisk i drift.

- API-nøgler, databasepasswords og lignende ligger krypteret med SOPS og age i repoet. De dekrypteres først på serveren ved deploy.
- Hemmeligheder gives til containerne som filer, som kun containerens bruger kan læse. Miljøvariabler ender for let i logs og fejlrapporter.
- Test og drift har hver deres nøgler.
- Age-nøglen, Restic-passwordet, root-passwordet til nødkonsollen og gendannelseskoderne til totrinsbekræftelse ligger i en password-manager som Bitwarden, der er gratis.
- Nøgler skiftes én gang om året, og med det samme ved mistanke om læk. Minubas Client Secret og databasepasswordet, der tidligere har stået i en chat, skiftes ved flytningen.
- Minuba-tokens for hver kunde og bruger ligger krypteret i databasen, se Database og flere kunder.

## Login og adgang

Brugerne logger ind med egne konti på platformen, typisk med en passkey på telefonen, og forbinder bagefter deres Minuba-konto. Login afhænger ikke af Minuba, så platformen kan leve videre, når Minuba udfases.

Login bygges ind i appen med et bibliotek som Better Auth, der understøtter passkeys, totrinsbekræftelse og flere kunder (organisationer). Sessioner gemmes i Postgres. En separat login-server er ikke nødvendig i starten.

| Rolle | Hvem | Må | Login |
| --- | --- | --- | --- |
| Platformadmin | Dig | Alt på tværs af kunder. Admin-delen kan kun nås over WireGuard. | Passkey og fysisk sikkerhedsnøgle |
| Kundeadmin | Fx HDJ's direktør | Brugere, moduler og indstillinger for egen virksomhed | Passkey eller password med totrinsbekræftelse |
| Kontor | Fx bogholder | Sager, fakturering og debitorer i egen virksomhed | Passkey eller password med totrinsbekræftelse |
| Montør | Håndværkere | Egne sager, talebeskeder og bekræftelser | Passkey (Face ID eller fingeraftryk), reserve via QR-kode fra kundeadmin |

- En montørs telefon forbliver logget ind i 30 dage, så han ikke skal logge ind hver morgen. Fakturering og lukning af sager kræver en ny bekræftelse med Face ID.
- Mister en montør sin telefon, kan kundeadmin lukke enhedens session med det samme.
- Cookies er ,  og . Formularer har CSRF-beskyttelse, login har grænse for antal forsøg, og alle logins logges.

Hver bruger forbinder sin egen Minuba-konto én gang via OAuth. Agenten handler med netop den brugers token, så Minuba viser, hvem der gjorde hvad. Tokens ligger krypteret i databasen.

Disse konti giver adgang til hele platformen og skal beskyttes med passkey eller fysisk sikkerhedsnøgle, ikke SMS:

- Hostinger (styrer serveren og nødkonsollen)
- Cloudflare (styrer domæne og trafik)
- Domæneregistrator, hvis det ikke er Cloudflare
- GitHub (koden og deploy)
- Dine egne enheder med WireGuard-nøgler (skærmlås og diskkryptering)
- Claude og Anthropic Console (API-nøglerne)
- Backup-lageret
- Din mail (bruges til at nulstille alt det ovenstående)
- Password-manageren

## Database og flere kunder

Alle kunder deler én Postgres-database og de samme tabeller, adskilt af et kunde-id. Det er databasen selv, der håndhæver adskillelsen med rækkesikkerhed. Det er den billigste model at drive for mange små kunder, og en stor kunde kan senere få sin egen database.

- Hver tabel med kundedata har kolonnen , som altid skal udfyldes. Indeks starter med .
- Rækkesikkerhed (RLS) er slået til på alle kundetabeller. Appen sætter kunden for hver transaktion med .
- Glemmer koden at sætte kunden, viser databasen ingen rækker. En fejl giver altså tomme skærme, ikke en anden kundes data.
- En automatisk test prøver ved hver deploy at læse på tværs af to testkunder og skal fejle.

| Rolle | Bruges af | Rettigheder |
| --- | --- | --- |
|  | Deploy | Ejer tabellerne og ændrer skemaet. Bruges kun under migreringer. |
|  | App og workers | Læser og skriver data under rækkesikkerhed. Kan ikke ændre skemaet eller slå rækkesikkerhed fra. |
|  | Agentens analyseværktøj | Læser kun udvalgte views, også under rækkesikkerhed. |
|  | pgBackRest | Kun det, backup og WAL-arkivering kræver. |
|  | Dig, kun over WireGuard | Fuld adgang til fejlsøgning. Hver brug logges. |

- Minuba-tokens og andre hemmeligheder for kunder krypteres i appen, før de gemmes, med en nøgle pr. kunde. Nøglerne er selv krypteret med en hovednøgle fra SOPS.
- Alle backups er krypterede.
- En revisionstabel gemmer hvert login og hver handling, agenten udfører. Rollen  kan kun tilføje rækker, aldrig ændre eller slette.

Lydfiler, PDF'er og billeder ligger på serverens disk med kunde-id først i stien, og Restic tager backup af dem. Databasen gemmer kun henvisningen, og filer hentes via links, der udløber efter få minutter. Når platformen kommer på flere servere, flyttes filerne til et objektlager.

Skemaændringer er versionerede (fx med Drizzle) og kører automatisk ved deploy, efter de er afprøvet på en kopi i testmiljøet. Store ændringer deles i flere trin (udvid, flyt data, ryd op), så appen aldrig skal ned.

Ordrer, timer, materialer og fakturaer fra Minuba-arkivet flyttes fra Supabase til HDJ's del af databasen. Views med fx dækningsgrad pr. sagstype genberegnes hver nat, og agenten læser dem via .

PgBouncer sættes foran Postgres, når antallet af forbindelser vokser. Det er ikke nødvendigt fra dag ét.

## Agenter og talebeskeder

En talebesked bliver gemt som et job i databasen, før der sker noget andet. Derefter arbejder agent-workeren sig igennem trinene, indtil montøren har fået en kvittering. Fejler et trin, prøves det igen fra det sidst gemte punkt.

- Appen deler optagelsen i bidder på cirka 30 sekunder og sender dem løbende. Uden dækning gemmes de på telefonen og sendes senere. Hver bid har sit eget id, så intet kommer med to gange.
- Appen gemmer bidderne på serverens disk, opretter et job i køen og sender straks besked om, at beskeden er modtaget.
- Telefonens indbyggede talegenkendelse skriver teksten, mens montøren taler, og sender den med lyden. Det er gratis. Er teksten tom eller usikker, skriver Whisper på serveren lyden ud igen. Lange optagelser til tilbudsmodulet køres også gennem Whisper.
- Claude får teksten sammen med montørens sager for dagen, modulet og værktøjer til opslag i Minuba. Resultatet er en plan i fast format, fx sag 12775, 2 timer, 3 meter rør.
- Koden kontrollerer planen: at sagen findes og hører til montøren, at materialerne findes i varekataloget, og at mængderne er rimelige. Priser tages altid fra kataloget. Er noget uklart, spørger agenten tilbage i stedet for at gætte.
- Interne handlinger som at oprette eller opdatere en sag og registrere timer og materialer udføres direkte via Minubas API med montørens eget token. Hvert kald har en nøgle, så et job, der køres igen, aldrig gør det samme to gange.
- Montøren får en notifikation og hører svaret læst op i appen, fx »Sag 12775 er opdateret med 2 timer og 3 meter rør. Bekræft.« Oplæsningen bruger telefonens indbyggede stemme. Kommer notifikationen ikke frem, venter kvitteringen i appen.
- Montøren bekræfter med en knap eller ved at sige det. Først da sættes sagen til fakturering og lukkes i Minuba. Siger han »ret …«, starter agenten forfra fra trin 4 med rettelsen.
- Lydfil, tekst, plan, API-kald og resultat gemmes i revisionstabellen.

- Køen ligger i Postgres (fx pg-boss eller Graphile Worker). Den giver nye forsøg med stigende pause, en tidsgrænse pr. trin og en liste over job, der er fejlet tre gange. Den sender besked til dig og til montøren.
- Workers gemmer intet lokalt. Hvert trin gemmer sit resultat i databasen, så en genstartet worker fortsætter, hvor den slap.
- Flere workers kan køre side om side og på flere servere, når der kommer flere kunder.

- Agent SDK's indbyggede værktøjer til terminal, filer og web er slået fra. Agenten har kun platformens egne værktøjer, hver med et fast format.
- Værktøjerne håndhæver selv kundens og brugerens rettigheder i koden. Modellen kan ikke tale sig uden om dem.
- Udskrifter, PDF'er og tekster fra Minuba er data, ikke instrukser. Agenten følger aldrig ordrer, der står i dem.
- Alt, der rører kunder eller penge, kræver montørens bekræftelse: fakturering, MobilePay, mails til kunder og sletning.
- Hver kunde har et dagligt loft for AI-forbrug. Modellen sidder bag et lag i koden, så den kan skiftes, og simple trin kan bruge en hurtigere og billigere model.

Den bruges kun til opgaver, Minubas API ikke kan klare. Den kører Playwright i sin egen container uden adgang til databasen og får én afgrænset opgave ad gangen. Den kører kun navngivne, forud godkendte forløb, aldrig fri browsing. Den logger ind med kundens robotbruger, ikke en admin-bruger, og gemmer et skærmbillede før og efter. Tjek, om Minubas vilkår tillader automatiseret login.

Optagelser på 30–60 minutter klares med samme opdeling i bidder. Agenten læser historiske views via  og laver et udkast til tilbud, som et menneske godkender. Kunden skal vide, at samtalen optages.

## Backup og gendannelse

Databasen sikres løbende, så der højst går 5 minutters data tabt. Hele platformen kan bygges op på en ny server ud fra git og backuppen. Backups ligger hos en anden udbyder end Hostinger og kan ikke slettes fra serveren.

| Hvad | Værktøj | Hvor ofte | Gemmes i |
| --- | --- | --- | --- |
| Postgres | pgBackRest med WAL-arkivering | Løbende, fuld backup hver uge | Cloudflare R2: 14 dage, hvor databasen kan gendannes til et vilkårligt tidspunkt, plus én fuld backup pr. måned i 12 måneder |
| Lydfiler, PDF'er, billeder og øvrige filer | Restic | Hver nat | Cloudflare R2 og din egen pc: 7 daglige, 4 ugentlige og 12 månedlige |
| Kode, konfiguration og krypterede hemmeligheder | Git | Ved hver ændring | GitHub og din egen computer |
| Hele serveren | Hostingers ugentlige backup og manuelle snapshots | Hver uge og før større ændringer | Hos Hostinger, inkluderet i KVM 2 |

Backup-nøglen på serveren kan kun skrive i R2, ikke slette, og bucket'en har slettebeskyttelse. Kopien på din pc hentes af pc'en selv over WireGuard, så serveren slet ikke kan nå den.

Cloudflare R2 er gratis op til 10 GB om måneden og koster derefter 0,015 dollars pr. GB (se Kilder). Cloudflare kan bede om et betalingskort for at slå R2 til, men trækker intet inden for de 10 GB. Kopien på din pc er gratis.

- Hver måned gendannes den seneste backup automatisk i testmiljøet, og antallet af rækker sammenlignes. Fejler det, får du besked.
- Hvert kvartal bygges hele platformen op på en ny VPS ud fra git og backuppen, og tiden måles mod målet på 4 timer.

Krypteringsnøglerne til pgBackRest og Restic ligger i password-manageren. Uden dem kan backuppen ikke bruges.

## Overvågning og drift

Du skal kun høre fra platformen, når et menneske skal handle. Alt andet vedligeholdes automatisk. Alarmer kommer som push på din telefon via ntfy, som er gratis.

| Hvad | Hvordan | Alarm når |
| --- | --- | --- |
| Er appen oppe | En Cloudflare Worker på den gratis plan kalder  hvert minut og sender push via ntfy.  tjekker også database, kø og tunnel. | Nede i 2 minutter |
| Fejl i koden | Fejl logges og grupperes på serveren. En ny type fejl sender push. | En ny type fejl eller en pludselig stigning |
| Serverens ressourcer | Beszel, som er gratis og kører på serveren | Disk over 80 %, eller RAM over 90 % i 10 minutter |
| Jobkøen | Antal ventende job og alderen på det ældste | Ældste job er over 5 minutter gammelt, eller et job er fejlet 3 gange |
| Backup | Status for seneste backup og seneste WAL-arkivering | Backup over 26 timer gammel, eller WAL-arkivering over 10 minutter gammel |
| Sikkerhed | SSH-logins, sudo, CrowdSec-blokeringer, Lynis | Hvert login (til orientering) og nye kritiske fund |
| AI-forbrug | Forbrug pr. kunde pr. dag | En kunde når sit loft |

Alle tjenester logger i JSON med job-id og request-id, så et forløb kan følges på tværs af containere. Logs indeholder id'er, ikke indholdet af talebeskeder. De læses i en log-viser, der kun kan nås over WireGuard.

- Sikkerhedsopdateringer hver nat, med genstart kl. 04 ved behov.
- Ingen certifikater at forny på serveren. Cloudflare står for dem.
- Logrotation, og gamle Docker-images ryddes op hver uge.
- Lydfiler slettes automatisk efter 90 dage. Teksten bliver på sagen.
- Views til analyse genberegnes hver nat.
- Renovate opretter hver uge ændringsforslag med nye versioner. GitHub Actions tester dem, og du godkender dem. Intet opdateres automatisk i drift.
- Lynis og en test af gendannelse kører hver måned.

- Hver uge, cirka 10 minutter: kig på overvågningen og listen over fejlede job.
- Hver måned: godkend opdateringer, og læs Lynis-rapporten og resultatet af gendannelsestesten.
- Hvert kvartal: genopbyg platformen på en ny VPS som øvelse.

## Udvikling og deploy med Claude Code

Claude Code ændrer appens kode via pull requests og driver serveren direkte over WireGuard. Alt, den ændrer, skrives ind i ét repo, og deploy til drift kræver dit klik. Alle værktøjerne her er gratis.

| Mappe | Indhold |
| --- | --- |
|  | App, API og mobil webapp |
|  | Agent-workeren med Agent SDK |
|  | Playwright-forløb til Minuba |
|  | Skema, migreringer og regler for rækkesikkerhed |
|  | Klient til Minubas API |
|  | Opsætning og hærdning af serveren |
|  | Docker Compose for drift og test, Caddy og cloudflared |
|  | Hemmeligheder krypteret med SOPS |
|  | Arkitektur og drejebøger til fejlsituationer |
|  | Regler for Claude Code i repoet |

- Claude Code arbejder på en gren og opretter en pull request.
- GitHub Actions kører kodetjek, typetjek og tests, herunder testen af adskillelse mellem kunder. Selve images bygges først på serveren ved deploy.
- Når en ændring er flettet ind, deployes den automatisk til testmiljøet på , som har sin egen database med testdata.
- Deploy til drift kræver din godkendelse i GitHub. Derefter henter en GitHub-runner på serveren koden, bygger og scanner images med Trivy, kører migreringer og udskifter containerne én ad gangen. Runneren er gratis og forbinder sig selv ud til GitHub, så den kræver ingen åben port.
- Fejler sundhedstjekket efter deploy, rulles der automatisk tilbage til forrige version.

Appen kører i to kopier bag Caddy, så den ene kan udskiftes, mens den anden svarer. Workers gør det igangværende job færdigt eller lægger det tilbage i køen, før de stopper.

Ansible sætter en ny Ubuntu LTS-server op fra bunden: brugere, SSH, UFW, WireGuard, Docker, CrowdSec, opdateringer, backup og overvågning. Det samme script bruges ved øvelsen hvert kvartal.

- Ændringer i appens kode sker via pull requests og godkendt deploy.
- Claude Code logger ind på serveren som brugeren deploy med sudo over WireGuard og må sætte den op og drive den. Hver ændring skrives ind i repoet, fx i Ansible eller Compose, så serveren altid kan bygges op igen.
- Nye tabeller skal have  og regler for rækkesikkerhed, ellers fejler testen.
- Hemmeligheder skrives aldrig i klartekst, heller ikke i logs eller testdata.

## GDPR og data

Hver kunde er dataansvarlig for sine medarbejderes og slutkunders data, og du er databehandler. Du skal derfor have en databehandleraftale med hver kunde og med hver underleverandør, der behandler persondata. Afsnittet er ikke juridisk rådgivning, så få aftaleskabelonerne gennemgået.

| Leverandør | Behandler | Placering |
| --- | --- | --- |
| Hostinger | Server, database og alle data | EU (Tyskland) |
| Cloudflare | Al webtrafik undervejs og krypterede backups i R2 | Amerikansk virksomhed. Vælg EU som placering for R2. |
| Anthropic | Udskrifter og opslag, der sendes til Claude | Tjek i Anthropics kommercielle vilkår |
| Apple og Google | Lyd, når telefonens talegenkendelse bruges | Tjek, om genkendelsen kan køre på selve telefonen |

For amerikanske leverandører skal overførslen have et lovligt grundlag, typisk EU-US Data Privacy Framework eller EU's standardkontraktbestemmelser. Tjek det i hver leverandørs databehandleraftale.

- Lydfiler slettes efter 90 dage. Udskriften bliver på sagen.
- Sagsdata opbevares, så længe kundeaftalen løber. Ved ophør udleveres data til kunden og slettes derefter.
- Data kan eksporteres og slettes pr. kunde og pr. person, så indsigt og sletning kan besvares.

Ved et brud underretter du kunden uden unødig forsinkelse, så kunden kan nå sin frist på 72 timer over for Datatilsynet. En drejebog for det ligger i .

- Montørernes talebeskeder: Kunden skal informere sine medarbejdere om, hvad der optages, hvad det bruges til, og at telefonens talegenkendelse kan sende lyden til Apple eller Google.
- Tilbudsmodulet optager samtaler med private kunder. Før det bygges, laves en konsekvensanalyse (DPIA), og kunden skal informeres, før der optages.

## Skalering til flere kunder

Platformen vokser i fire trin, og det er målinger fra overvågningen, der udløser næste trin, ikke en dato eller et antal kunder. Ingen af trinene kræver, at koden skrives om, fordi app og workers ikke gemmer noget lokalt.

- er en opgradering i hPanel og tager minutter. Testmiljøet flyttes samtidig til en lille server for sig.
- løfter oppetiden: en standby-kopi af databasen kan overtage, hvis den primære server går ned. Det er trinnet, hvis en kunde kræver mindre nedetid end 99,5 %.
- kører app og workers på flere servere, og Cloudflare fordeler trafikken mellem dem. Filerne flyttes samtidig fra serverens disk til et objektlager. Store kunder kan få deres egen database, mens resten deler.

## Ressourcebudget og løbende priser

KVM 2 kan bære platformen for de første kunder: den faste drift bruger cirka 6 af de 8 GB RAM. Whisper, browser-robotten og testmiljøet kører kun ved behov og ét ad gangen. Ud over KVM 2 og Claude-abonnementet er domænet den eneste faste udgift.

| Del | RAM-loft |
| --- | --- |
| Postgres | 2 GB |
| (scanning af PDF'er og vedhæftninger) | 1,2 GB |
| Agent-workers, 2 stk. | 1 GB |
| App, 2 kopier | 0,8 GB |
| Operativsystem og Docker | 0,5 GB |
| Caddy, cloudflared og CrowdSec | 0,4 GB |
| Beszel (overvågning) | 0,2 GB |
|  |  |
| Whisper, kun ved behov | ca. 1 GB |
| Browser-robot, kun ved behov | 0,75 GB |
| Testmiljø, kun ved behov | ca. 1 GB |

Ligger RAM fast over 80 %, er det tid til KVM 4.

| Post | Pris |
| --- | --- |
| Hostinger KVM 2 | 8,99 dollars om måneden ved 24 måneders binding, 14,99 dollars ved fornyelse () |
| Claude-abonnement | Pro, mens dispatcheren bygges, og Max, når agenten går i drift. Max' 100 dollars i API-credits om måneden dækker agenten (). HDJ's forbrug anslås til 130–330 kr. om måneden. |
| Domæne | Gratis .cloud det første år med KVM 2, ellers ca. 100 kr. om året for .dk eller .com |
| Cloudflare: DNS, Tunnel, Worker og R2 op til 10 GB | 0 kr. |
| GitHub: privat repo, Actions og runner på serveren | 0 kr. |
| WireGuard, Postgres, Caddy, CrowdSec, UFW, Lynis, Restic, pgBackRest, ClamAV, Whisper, Beszel, Trivy, SOPS og Ansible | 0 kr. (open source) |
| Bitwarden og ntfy | 0 kr. |
| Web push og oplæsning med telefonens stemme | 0 kr. |

- R2 over 10 GB: 0,015 dollars pr. GB om måneden.
- Apple-udviklerkonto til 99 dollars om året, hvis appen skal i App Store. Webappen er gratis.
- En betalt tale-til-tekst-tjeneste eller KVM 4, hvis den gratis talegenkendelse ikke er god nok.

AI-forbrug måles pr. kunde, så det kan faktureres videre.

## Opsætningsrækkefølge

Konti og nøgler kommer før serveren, og serveren skal være hærdet og have backup, før der kommer kundedata på. Rensningsmodulet er den første leverance.

- Opret en gratis Bitwarden-konto, og læg nødkuverten ind.
- Slå totrinsbekræftelse til på alle konti i listen under Login og adgang.
- Vælg domæne (gratis .cloud med KVM 2 eller .dk/.com), og lad Cloudflare stå for DNS.
- Når agenten skal i drift: opgradér til Max, opret Console-organisationen, og kobl den til planen. Koblingen kan ikke ændres bagefter.
- Opret en Cloudflare R2-bucket til backup med EU som placering, og sæt WireGuard op på din pc.
- Opret et privat GitHub-repo med mappestrukturen fra afsnittet om udvikling.

- Bestil KVM 2 med Ubuntu LTS i Tyskland, og læg din SSH-nøgle ind ved bestillingen.
- Slå Hostingers firewall til, så den kun lukker WireGuard (UDP 51820) ind og SSH fra din egen IP-adresse, indtil WireGuard virker.
- Kør Ansible: brugere, SSH, UFW, WireGuard, Docker, CrowdSec, opdateringer, swap og tidsserver.
- Luk SSH på den offentlige adresse, og test nødkonsollen i hPanel.
- Kør Lynis første gang, og ret fundene.

- Postgres med roller, rækkesikkerhed og pgBackRest. Test en gendannelse.
- Caddy og cloudflared med  og testmiljøet.
- Overvågning og alarmer til din telefon.
- GitHub Actions med tests, scanning og godkendt deploy.
- Skift Minubas Client Secret og databasepasswordet, og flyt data fra Supabase.

- Login med passkeys, roller og Minuba-kobling.
- Optagelse i bidder, jobkø og tale til tekst.
- Agenten: fortolkning, kontrol, handlinger i Minuba, kvittering og bekræftelse.
- Automatisk oprettelse af rensningssager ud fra rekvisitioner på mail.
- Databehandleraftaler med HDJ og underleverandørerne.
- Pilot med de to spulere, gennemgang efter 2 uger, og derefter i drift.

## Kilder

- 
- 
- 
- 
- 
- 
- 
- 
- 
