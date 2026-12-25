# Semblet

Platform til håndværkere. HDJ Kloak & Entreprenør er kunde nummer 1.

## Modul 1: rekvisitioner på mail bliver til sager i Minuba

Hvert 15. minut hentes nye mails fra den fælles postkasse. Tre lag:

1. **Regler** (`src/mail/rules/`) læser kundens format: PDF'ens tekstlag (AB, FAB), mailteksten (SAB) og lokal OCR til skærmbilleder.
2. **Kontroller** (`src/mail/kontrol.ts`) godkender kun, når kunde, rekv.nr., adresse og opgave er sikre.
3. **Reserve og menneske:** ikke sikker → Claude Sonnet (ét kald, fast skema, samme kontroller) → ellers mail om manuel behandling.

Dispatcheren (`src/worker/`) binder det sammen. `npm run proev` kører den én gang på testkunden.

Det kundespecifikke er data: `config/tenants/<kunde>.json`.

## Kom i gang

```
npm ci
npm run check
```

Kræver `pdftotext` (poppler-utils) og til OCR `tesseract` med dansk sprogpakke.

## Testdata

`fixtures/mail/` er rigtige rekvisitioner med anonymiserede lejeroplysninger. Facit er de ordrer, HDJ selv har oprettet i Minuba. Rigtige rekvisitioner med persondata ligger kun i `fixtures/private/`, som aldrig kommer i git.
