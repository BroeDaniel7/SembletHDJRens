# Agentviden: fra rekvisitionsmail til sag i Minuba

11. december 2026 · Daniel Broe

Vidensbase for agenten, der skal læse spuling@hdjke.dk og oprette rensesager i Minuba. Bygget på testen 11. december 2026 (9 rigtige sager, se `moede-hdj-2026-11-12/test-mail-til-sag-2026-12-11.md`) og en analyse af 289 ordrer i afdelingen Spul Og Rens, der var aktive eller ændret siden 20. oktober 2026.

Agenten må gerne være klog, men den gætter ikke: ved tvivl lægges sagen i tjek-køen til et menneske.

**Læsning (ændret 17. december 2026, aften: regler først):** Appen på KVM 2 læser mailen med faste regler pr. format: PDF'ens tekstlag (AB og FAB har et), mailteksten (SAB) og lokal OCR til skærmbilleder (Barfoed, hvert billede læses to gange, og tallene skal være ens). Koden kontrollerer felterne: kunde ud fra rekvisitionen, ikke afsenderen, rekv.nr.-mønster pr. kunde, samme rekv.nr. i emne og PDF, telefonformat og adresse. Reglerne er kun sikre, når alle kontroller er bestået. Mangler et felt, eller er der uoverensstemmelse, slås en ukendt kunde først op i Minuba (findes den ikke, meldes den som ny kunde uden Claude), og ellers læser Claude mailen via API (ét kald pr. mail), og svaret går gennem de samme kontroller. Modellen er Sonnet (besluttet 18. december 2026). Består svaret heller ikke, oprettes intet: mailen bliver ulæst i spuling@, og Jesper får én mail pr. rekvisition med årsagen i klart sprog (fx "Kan ikke se, hvem kunden er: afsenderen er ikke på kundelisten") og rekvisitionen vedhæftet. Det samme sker, hvis Claude er nede eller over loftet. I testperioden går de mails til Daniel. Mangler kun lejertelefon eller lejernavn, oprettes sagen alligevel med en note om, hvad der mangler (krav R10 fra mødet). I piloten bliver alt til kladder, som et menneske godkender. Et nyt format får sin egen regel, som Claude Code skriver ud fra et eksempel. Appen logger ikke ind på AI-tjenester gennem en browser, fordi det er forbudt efter vilkårene og ustabilt. Prototype: `kode/mail-regler.py` (porteret til `src/mail/rules/`).

> Kopi af projektdokumentet `agent-viden/rekvisition-til-sag.md` i claude.ai-projektet HDJKE pr. 22. december 2026. Ret begge steder, eller lad repoet være den gældende kilde fra nu af.

## 1. Flowet pr. mail

1. **Læs** mailens afsender, emne, tekst og alle vedhæftninger (PDF, billeder). Videresendte mails: brug den oprindelige afsender i den citerede header ("Fra: …").
2. **Sortér**: er det en rense- eller spulesag? Hvis nej (vandrør, vandledning, opgravning, tag, fliser, kerneboring, tilbud): opret intet, send til Jesper.
3. **Udtræk** felterne i afsnit 4 til et fast skema med sikkerhed pr. felt.
4. **Find kunden** ud fra afsenderdomæne og fakturamodtager (afsnit 3).
5. **Dubletkontrol** (afsnit 5). Findes sagen, opret intet, log "dublet af ordre X".
6. **Find eller opret arbejdsadressen** (afsnit 6).
7. **Opret ordren som kladde** med felterne i afsnit 7, og vedhæft original-PDF/billeder.
8. **Giv besked** til tildelt med ansvarlig i Cc (afsnit 7a), når ordren er oprettet og kontrolleret.
9. **Godkend** kun, når alle obligatoriske felter er sikre. I pilotperioden godkender et menneske.
10. **Log alt**, også det, der ikke blev oprettet, og hvorfor.
11. **Markér mailen som læst, og flyt den til mappen "Behandlet"** i spuling@ (besluttet 17. december 2026), så alle kan se, at mailen er håndteret. En ulæst mail ser ubehandlet ud. Mails i tvivl bliver ulæste i indbakken, så et menneske ser dem. Mappen ligger i roden af postkassen ved siden af Indbakke. Der findes også en "Behandlet" under Slettet post, så slå mappen op på id, ikke på navn.

## 2. Formater set indtil nu

| Kunde | Kanal | Kendetegn | Felter at hente |
| --- | --- | --- | --- |
| FAB (Fyns almennyttig boligselskab) | PDF "Rekvisition – Drift – Nr. 8xxxxx", emne "RekvNr. X, <opgave>" | Side 2 er standardvilkår, ignorér | Nr., dato, FAB's nummer uden overskrift (fx 1-64-15-18, skrives som note), "Til udførelse", leveringsadresse (evt. lejernavn) og lejertelefon, "Bestilt af" (driftskoordinator, afdeling, driftscentrets mail), EAN, 30 dage |
| Arbejdernes Boligforening Odense | PDF "REKVISITION", emne "Rek. X fra ARBEJDERNES BOLIGFORENING vedr. <lejer>" | Dato som dd.mm.yy. "Rekvisitionen må kun bruges én gang" | Rekvisitionsnr., adresse for arbejdet, beboers tlf., arbejde der ønskes udført, bestilt af, færdigmeld til, **"Faktura skal stiles"**, interne oplysninger |
| Sydfyns Almene Boliger (SAB) | Ren mailtekst fra noreply@sab.dk, emne "Ordre R1xxxxxxxx" | Ingen PDF | Ordrenr., køber (afdeling + CVR), ansvarlig, ordrelinje, leveringsdato, lejemål, lejer (navn, mail, flere telefonnumre), adresse, bemærkninger, EAN |
| Barfoed Group | Fritekstmail fra vicevært med "Rekvisition nr. 5xxxx" i teksten + skærmbilleder fra deres lejerapp | Ingen PDF; data står i billederne | Rekv.nr., lejer, adresse, telefon, opgave fra billedet "Opgaveinfo" |
| TDC A/S | PDF "Rekvisition 248xxx / Arbejdsordre nr. 295xxx", sendt til Jimmy | Entreprise, ikke rens | AO-linjen (skal stå på fakturaen), leveringsadresse, byg.nr., EAN |

Endnu ikke set, men store i Minuba: **BOSERA** (41 rensesager, rekv.nr. 10xxxx), **Odense Boligselskab** (R + 10 cifre), **Andelsboligforeningen Hedelundparken** (bruger AB's nummerserie 14xxxx). Mange mindre kunder (Humlebo, Constantia, VVS-firmaer m.fl.) har ingen rekv.nr. på deres sager; de kommer formentlig pr. telefon eller fritekstmail.

## 3. Kunder (fast liste, ikke søgning)

Minubas API kan ikke søge kunder på navn. Brug denne liste og udvid den ved hver ny kunde. Afsenderen er kun en hjælp: rekvisitionens indhold afgør, hvem kunden er (23. december 2026).

| Afsender | Minuba-kunde | Kunde-id | Rekv.nr.-mønster |
| --- | --- | --- | --- |
| *@fabbo.dk | Fyns almennyttig boligselskab | 02a35863-1b44-43c3-8ec0-9cc1f8cdee8d | 6 cifre, 87xxxx–88xxxx |
| *@abodense.dk | ARBEJDERNES BOLIGFORENING | 3929585f-7843-4a87-b195-842a47d81710 | 6 cifre, 13xxxx–14xxxx |
| *@abodense.dk, når "Faktura skal stiles" er Hedelundparken | ANDELSBOLIGF. HEDELUNDPARKEN | ff2d0db7-1c4c-46dd-bd5f-3377e661ad87 | AB-serien |
| *@barfoedgroup.dk | Barfoed Group P/S | a5563bbf-a02d-4d98-a2b8-e21212aa441c | 5 cifre 5xxxx (og 1xxxx) + viceværtens initialer |
| noreply@sab.dk | Sydfyns Almene Boliger | f2a5f6da-020b-4b9f-90ea-4f35dba86283 | R + 9 cifre |
| (ukendt domæne) | BOSERA | edd68980-3672-465d-af09-69161c892a48 | 6 cifre, 10xxxx |
| (ukendt domæne) | ODENSE BOLIGSELSKAB | b90e6077-92b4-4e65-a4e9-e513ebbabb89 | R + 10 cifre |
| TDC (via Jimmy) | TDC A/S | ac71a390-1914-4de5-99e7-ed1b1e812395 | 248xxx + AO-linje |

Regler:
- **Fakturamodtageren vinder over brevhovedet.** AB administrerer andre foreninger; feltet "Faktura skal stiles" afgør kunden.
- **Dubletter i Minuba:** Arbejdernes Boligforening findes også som en gammel kunde (134ef940-…, 2 fakturaer fra 2020). TDC findes i 6 varianter; HDJ bruger "TDC A/S". Vælg altid id'et fra listen.
- Opret aldrig en ny erhvervskunde automatisk. En kunde, appen ikke kender, læses af Claude og slås op i Minuba. Ét sikkert match giver en kladde med note, ellers afgør et menneske det (ændret 23. december 2026).

## 4. Udtræksskema

`kunde_id`, `rekv_nr` (som skrevet), `rekv_nr_norm` (kun cifre, R-præfiks bevares), `rekv_dato`, `opgave_tekst`, `arbejdsadresse` (gade, nr., etage/side, postnr., by), `lejer_navn`, `lejer_telefoner` (liste), `lejer_mail`, `lejemaal`, `bestilt_af`, `bestiller_mail`, `bestiller_tlf`, `ean`, `betalingsfrist`, `fakturakrav` (fx "rekv.nr. SKAL påføres", AO-linje), `akut` (ja/nej + begrundelse), `opfoelgning` (ja hvis "stadig", "igen", "gentagelse"), `er_rens` (ja/nej), `sikkerhed` pr. felt, `uoverensstemmelser` (liste).

## 5. Dubletkontrol

- Slå op på `rekv_nr_norm` hos kunden i alle tilstande, også lukkede og afviste, de sidste 120 dage. Barfoed skrives fx "53692 JLH" i Minuba, så sammenlign kun cifrene.
- Samme rekvisition kommer igen (FAB 879700 kom to gange). Dublet = log og stop.
- Ingen rekv.nr.: sammenlign kunde + arbejdsadresse + opgave inden for 14 dage, og læg i tjek-køen ved fund.
- `opfoelgning` = ja: find seneste ordre på samme adresse og nævn den i beskrivelsen.

## 6. Adresser

- Arbejdsadressen oprettes som DELIVERY med `att` = "Lejer: <navn>" og `cellPhone` = første lejertelefon. Søg først blandt kundens adresser (FAB har over 200, AB næsten 2.000).
- Normalisér: "Vester/Vestre", "1. 1." = "1. sal, dør 1", "3.th", "lejl. 4", "EF".
- Kontaktadresse = kundens faste kontaktadresse. FAB: adressen med EAN 5790000394524 (id 44B9BB2C-0719-4CD8-A63E-C078BC9AD93A). Minuba kopierer den selv pr. ordre. AB, Hedelundparken og SAB: se `config/tenants/hdj.json`.
- Kendt fejl i stamdata: FAB's EAN-adresse står som "Vester Stationsvej 15" (rigtig: Vestre Stationsvej 5).

## 7. Felter på ordren (HDJ's konventioner)

| Felt | Regel |
| --- | --- |
| Overskrift | Ved oprettelse kendes udførelsesdatoen ikke: brug arbejdsadressen. HDJ navngiver i dag rensesager efter udførelsesdatoen "dd/mm-yy" (267 af 289), fordi de oprettes efter jobbet. SAB-sager navngives efter problem eller adresse. Adressen gælder, til andet er aftalt (Daniel, 31. december) |
| Ordretype | Forslag efter afsnit 8. Montøren kan rette den |
| Afdeling | Spul Og Rens (2F103D5D-3B82-4B93-85F1-D7E784B61B51) |
| Rekv.nr. (`reqno`) | Som på rekvisitionen. Barfoed: nummer + viceværtens initialer, som HDJ gør |
| Deres ref. (`theirref`) | Bestilleren i kort form, fx "Jens G.", "Jan Høj.", "Ulrik Siehr" |
| Beskrivelse | Opgaveteksten, lejer og alle telefonnumre, lejemål, særlige hensyn (fx "pas på rørsamlinger"). TDC: AO-linjen øverst |
| Tildelt | **Indtil Daniel siger til: Daniel Broe** (ansvarlig og tildelt), så ingen i HDJ forstyrres under test. Derefter altid Henrik som standard (besluttet 11. december 2026); han fordeler videre, fx slamsugning til Nikolaj |
| Ansvarlig | Aftales (Jesper eller Henrik) |
| Prisgrundlag | EXPENSELINES (efter forbrug); 286 af 289 rensesager bruger det |
| Vedhæftning | Original-PDF og billeder fra mailen |

## 7a. Mail efter oprettelse (besluttet 11. december 2026)

- **Hvornår:** kun når ordren er oprettet, læst tilbage med de rigtige felter, og vedhæftningerne er uploadet. Fejler et trin, sendes ingen mail til medarbejderen; i stedet får Daniel en fejlmail.
- **Til:** den tildelte medarbejder. **Cc:** den ansvarlige. Er det samme person, sendes én mail uden Cc. Er der flere tildelte, står de alle i Til. Samme adresse står aldrig to gange.
- **Adresser:** slås op i Minuba (`GET User`, feltet `email`) ud fra bruger-id. Henrik og Jesper har hdjke.dk-adresser; Daniel har en Gmail-adresse.
- **Under test** er Daniel både ansvarlig og tildelt, så kun han får mailen.
- **Én gang pr. ordre:** gem tidspunktet for afsendelse på ordren i loggen, så et nyt forsøg ikke giver en dobbeltmail.
- **Emne:** "Ny rensesag <ordrenr.>: <arbejdsadresse> – <kort opgave>". Akutte sager får "AKUT: " foran.
- **Indhold:** ordrenr. og status (kladde eller godkendt), kunde, rekv.nr., arbejdsadresse, lejer og alle telefonnumre, opgaveteksten fra rekvisitionen, foreslået ordretype, særlige hensyn og uoverensstemmelser. Rekvisitionen vedhæftes.
- **Afsender:** i piloten daniel@hdjke.dk via Microsoft Graph (`/me/sendMail`). I drift spuling@hdjke.dk, så svar bliver hos HDJ.
- **Log:** modtagere, tidspunkt og ordrenr. Ikke mailens indhold.

## 8. Ordretype ud fra opgaven

Fordeling i Spul Og Rens (289 sager): Spuling af afløb 109, Rensning af afløb 106, Rensning af faldstamme 46, Udkald weekend/aften 11, Tømning af fedtudskiller 6, Slamsugning 4, andet 7.

Regler i prioriteret rækkefølge, med træfsikkerhed målt på HDJ's egne beskrivelser:

1. Aften/weekend/udkald → **Udkald weekend/aften** (11 af 11)
2. Faldstamme → **Rensning af faldstamme** (45 af 49)
3. Slamsugning → **Slamsugning** (4 af 4)
4. Fedtudskiller → **Vedr Tømning af Fedtudskiller**
5. Kloak, brønd, tagbrønd → **Spuling af afløb** (kloak 76 af 86, brønd 9 af 10)
6. Toilet, køkken, vask, bad, gulvafløb → **Rensning af afløb** (køkken/vask 47 af 63, toilet 14 af 19, bad/gulvafløb 12 af 15)

Træfsikkerheden er målt på beskrivelser, HDJ skriver efter jobbet. Rekvisitionens tekst er mere upræcis, og den rigtige type afhænger ofte af, hvad montøren finder (fx tv-inspektion → "Andet arbejde"). Typen er derfor et forslag, som rettes ved indtalingen.

Ordretype-id'er: Rensning af afløb BC6518B4-FE0D-4F98-BDE0-460B14D50F11 · Spuling af afløb 9BCFBF6D-6903-4C2B-A6C7-F17608003158 · Rensning af faldstamme 57C06611-CA44-4C3E-93EB-4C613E9B2BBD · Slamsugning E23BB0C7-73B7-4840-8E74-5258F1D3C650 · Udkald weekend/aften 4A2A55AC-5F67-43FD-BCCB-97489120436C · Vedr Tømning af Fedtudskiller 4CB3E372-8915-4648-AA96-71EBD1EFFFF9 · Andet arbejde 7A51953A-0601-47C2-A402-3ECDB35BAA68 · Pumpeservice A61F866E-52DB-4B3C-A095-79873408FD5F

## 9. Personer og afdelinger i Minuba

| Hvem | Bruger-id | Note |
| --- | --- | --- |
| Henrik Berg | E3966D59-E736-4674-9EE2-B57C173231F9 | Hovedperson for rensesager |
| A Nicolaj Hansen | 2DA573E7-1845-462F-A607-B025FF8B8B77 | Muligvis "Nikolaj" fra mødet (ikke bekræftet). Bruges ikke af agenten, da alle sager går til Henrik |
| F Dan Lilleballe | A51A6334-DFF1-4CD3-AE2E-2C14635D45F9 | Kører også rensninger |
| I.Jesper Nielsen | BBCED506-9B42-400B-98DC-DC7F9E56ECAD | CEO; får entreprise og tvivlssager |
| Mette Nielsen | EDB279BC-A62F-4B57-896A-FF8A7BC47941 | Kontor, fakturering |
| Daniel Broe | 90B0596C-9B79-4D5C-8405-6454B0923EFC | Test |

Afdelinger: Spul Og Rens 2F103D5D-3B82-4B93-85F1-D7E784B61B51 · Jesper 192FD1FE-8974-4677-8622-249179686EC4 · Jimmy D7FA70CF-1D89-4908-BBBB-5327359FD996 · Vand Afd. C9EAF27B-7C4B-42A2-BB37-1421ADBE1363 · Forsikrings Afd. C696B430-6DD5-49B6-9279-C6E515195015.

Testkunde: "TEST Daniel Broe (API-test)", kundenr. 487, id 1DBB9D11-CD39-4180-988B-5166219B30A9.

## 10. Minuba API – fakta fra test

- Parametre sendes som query string eller formdata; flere værdier = samme nøgle gentaget (fx `userId`).
- `POST Order` kræver kun `name`, `clientId`, `orderTypeId`, `contactAddressId`. Ordren oprettes som ORDER_DRAFT; `POST Order/Approve` gør den NEW.
- `DELETE Order` sletter ikke, men afviser (REJECTED). Ordrenummeret er brugt.
- `POST File` kræver multipart/form-data (`file1`, …) og `orderId`. Filen vises som oprettet af integrationen "HDJKE API".
- `GET Order` uden `state` giver kun aktive ordrer. `forAllUsers=true` kræver Administrator. `include=addresses,client,employees,department`. `limit=1000` virker.
- `updatedAfter` skal have fuldt format, fx `2026-10-20T00:00:00.000+01:00`; en ren dato afvises.
- **`GET Order` ignorerer `clientId`, `reqno`, `page` og `offset`** (testet 17. december 2026): svaret er alle ordrer i tilstanden, sorteret efter ordrenummer, og uden `limit` kun de første 100. Dubletkontrol: ét kald pr. tilstand (aktive, `closed`, `completed`, `rejected`, `orderDraft`) med `forAllUsers=true`, `limit=1000` og `updatedAfter` = dagen før rekvisitionens dato, og filtrér derefter selv på kunde og `reqno` (kun cifre). Tjek, at `totalCount` ikke er større end antallet i svaret.
- **`start` bladrer** (testet 22. december 2026): `start=1000` springer de første 1000 rækker over. Virker på `Order` og `Address`. `limit` over 1000 afvises. Nødvendigt, for AB har 1.983 adresser, og 120 dages lukkede ordrer er over 1.400.
- **Fejl kommer med HTTP 200** og `success: "false"` plus `errors` (parameter og besked). `success` er en tekst, ikke en boolean.
- `GET Order?id=` finder ordren i alle tilstande. En kladde (`ORDER_DRAFT`) står både blandt de aktive og under `orderDraft`.
- `POST Order` tager også `deliveryAddressId`, `departmentId`, `reqno`, `theirref`, `description`, `responsibleId` og `userId` (tildelt), så `POST Order/User` er ikke nødvendig. Prisgrundlaget bliver EXPENSELINES af sig selv.
- Med `include=employees` står ansvarlig i `responsibleId` og de tildelte i `resources`. `responsibleEmployeeId` er et andet id.
- Id'er kommer med skiftende store og små bogstaver. Sammenlign uden forskel.
- `GET Client` ignorerer filtre på navn, søgetekst og mail (testet 23. december 2026). Hele listen (8.814 kunder) kan hentes med `limit=1000` og `start` i ni kald. Kundens mailadresse står på kontaktadressen og mangler ofte.
- Filindhold hentes med `GET File/Download?id=<fil-id>&type=file` (bruges af arkivfunktionen `minuba-archive-order`). Appens klient har ikke kaldet endnu.
- `GET Address` filtrerer på `clientId` og `id`, men ikke på postnummer eller type. `GET File?orderId=` svarer med listen i feltet `file`.
- Ordretypens navn står i feltet `desciptionList` (stavet sådan).
- Ingen webhooks og intet kald, der sender en faktura på mail. Polling på `updatedAfter`.
- Minuba har et testmiljø for registrerede partnere (partner@minuba.com).
- Åbent: sender `Order/Approve` en ordrebekræftelse til kundens kontaktmail?

## 11. Uoverensstemmelser og kanttilfælde

- Flere telefonnumre til samme lejer (SAB-eksempel med tre). Tag alle med og markér.
- Opgaveteksten i PDF og mail kan være forskellig (TDC: "vand fra tag" vs. "sprunget vandrør"). Brug PDF'en, og nævn mailens tekst.
- Rekvisition uden lejernavn (FAB 879700) eller uden telefon (når kundens system er nede).
- Mails med flere adresser i emnet (Barfoed "Korsgade 4 / Kongegade 7 / Mellemgade 8"): arbejdsadressen blev Mellemgade 8, Nyborg.
- Mails, der ikke er sager: kodeord, systemmails, interne beskeder. Ignorér og log.

## 12. Nøgletal til at måle effekten

- Rensesager i Minuba oprettes i dag i median 11 dage efter udførelsen (25 %-75 %: 7–18 dage, maks. 48). Målet er samme dag som rekvisitionen.
- I testen blev SAB-ordren og Barfoeds entreprisesag oprettet inden for timer efter mailen.
- Mål i piloten: andel korrekt kunde, adresse og ordretype; antal dubletter fanget; tid fra mail til sag.

## 13. Go-live for spuling@hdjke.dk

1. Få koden fra Jesper, log ind, og skift den. Koden er sendt i klartekst i emnefeltet af en mail fra Techno-Design.
2. **Adgang (status 17. december 2026):** spuling@ er en fælles postkasse, som daniel@hdjke.dk har fuld adgang til (vises i hans Outlook). Daniel har ikke administratorrettigheder i M365. Pilot: app-registreringen "HDJ Spuling Agent (pilot)" i HDJ's Entra med delegerede Graph-rettigheder (User.Read, offline_access, Mail.ReadWrite.Shared, Mail.Send). Mail.ReadWrite.Shared er nødvendig for at flytte mails til "Behandlet"; Mail.Read.Shared er ikke nok. Appen logger ind som daniel@, læser spuling@ og sender beskeden fra daniel@. Kræver samtykket administratorgodkendelse, klikker Techno-Design én gang. Før Henrik bliver standard: skift til agentens egen identitet med afsender spuling@.
   - Test 17. december 2026: AB-rekv. 140095 videresendt til spuling@ blev læst (mail og PDF) som daniel@ i Outlook på nettet. Dubletkontrollen fandt ordre 25480 (lukket 2. december), så intet blev oprettet. Korrekt resultat.
3. **Skyggedrift** (1–2 uger): agenten læser alle mails og skriver, hvad den ville have gjort. Sammenlign med det, Mette opretter, som i testen 11. december.
4. **Kladder**: agenten opretter kladder, og Henrik eller kontoret godkender.
5. **Drift**: agenten godkender selv sikre sager; tvivl går i tjek-køen. Fejl går til Daniel på mail, og HDJ falder tilbage på papir.
6. Først når trin 4 virker: HDJ skriver til kunderne om den nye adresse.
