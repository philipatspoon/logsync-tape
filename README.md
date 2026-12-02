# Logsync Tape

Operatörens manus och inspelningslogg för inspelningar "live on tape". Stega genom replikerna, logga tagningar mot kamerans tidskod och exportera klippunderlag till Claude/ChatGPT. Manuset klistras in via Importera och sparas lokalt i webbläsaren. Värdskärm och prompter finns inte i Tape.

## Starta lokalt

I den här katalogen:

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

Öppna **http://127.0.0.1:8000/**. Använd samma adress och webbläsarprofil varje gång: manus och loggar sparas lokalt i webbläsaren. Appen kan även öppnas som `index.html`, men då används en annan lagringsplats. Pages-adressen `https://philipatspoon.github.io/logsync-tape/` är förberedd men ännu inte publicerad.

## Under inspelningen

- Välj **Inspelningsblock** (1 → 4 → 3 → 2) eller **Programordning** (1–8) överst i manuslistan.
- **← / →**, mellanslag eller presentationsklicker stegar. Markörer med ▶️ är inslag som läggs in i efterhand och hoppas över vid stegning.
- Ett alternativ ligger under sitt huvudkort. Klicka på alternativet i listan eller på knappen under repliken för att logga mot det. Nästa pil går vidare efter huvudkortet.
- **R** startar/stoppar REC-loggen. Synka tidskoden mot kameran vid varje nytt kameraklipp, särskilt vid Rec Run. Synkfönstret stöder kamera/OCR, manuell tidskod och mobil. Mobilens kamera kräver en publicerad HTTPS-version av Tape; localhost på datorn kan inte användas som mobiladress. Pages är ännu inte publicerad, så använd datorns kamera eller manuell synk tills dess. Mobiladressen kan ändras under Med mobil (QR).
- **Shift+1: Bra tagning** väljer aktuell tagning (★).
- **Shift+2: Omtag** börjar nästa tagning för aktuellt kort.
- **Shift+3: Alternativ tagning** markerar aktuell tagning som ett alternativ.
- **Shift+4: Slask** skickar hela aktuell tagning till Slask i klippunderlaget, även om den också har ★.
- **C** skriver en kommentar. Tidskod, kort och tagning låses när du börjar skriva.
- **T** startar/pausar timern. Den är separat från kamerans tidskod.

Följdfråga är en korttyp för oskriptade svar eller frågeplatshållare. Den är ingen loggtagg. Tagningsnummer är separata per kort/version och ökar endast med Omtag; REC-stopp eller kortbyte ökar dem inte automatiskt.

## Manus och block

Under **Redigera → Importera från Google Docs** klistrar du in formaterad text från Docs eller ren text/Markdown. `## 1. Titel` till `## 8. Titel` blir segment. `3B`, `4 a.` och `(5c)` bevaras som delsegment. Extra påor/avor ligger under segment 8.

**Ersätt aktiv episod** bevarar loggen och matchar kort-id:n först på text, sedan på ordning inom segmentet. Vid stora omskrivningar behöver du granska kopplingarna. Loggrader för borttagna kort finns kvar i exportens Övriga anteckningar. Import stoppar eventuell REC.

Varje segment har block och plats som kan ändras. Kort kan ha ett eget block: 3B och extrapåor har block 4. Kortets block kan sättas till **Följ segment** om det ska följa segmentets inställning. Inspelningsschemat styr standardvärdena, inklusive segment 6 i block 2. Block 2 spelas i ordningen 5, 6, 4.

## Export och backup

**Exportera logg** ger Markdown och CSV med segment, block, kort och tagning. Markdown innehåller tabeller i programordning, loggade IN/OUT-gränser, ★, målbin, alternativ, följdfrågor, kommentarer, transkript och JSON. Klipparen behöver kontrollera de exakta klippunkterna mot transkriptet. Inslag visas på sin plats som ”läggs in i efterhand”.

Premiere-strukturen är en bin per segment plus **Slask**. Exporten beskriver strukturen; den skapar inte själv ett Premiere-projekt.

**Redigera → Exportera backup** sparar manus, logg, tagningar, val och transkript. **Läs in backup** återställer dessa utan att skriva över datorns tidskodssynk och mobilparning. Ta backup efter inspelningen.

## Hjälpapp för transkribering (Mac)

Den separata appen finns i `helper/Logsync Tape.app` och `Logsync-Tape-app.zip`. Den kräver Apple silicon, macOS 13+ och internet vid första starten. Öppna den lokala appen en gång för att registrera `logsync-tape://`, eller kör:

```sh
bash "helper/Logsync Tape.app/Contents/Resources/run.sh"
```

Detta startar den riktiga hjälpappen och kan hämta Python och paket. Det är inte gjort som en del av ombyggnaden. Installeraren pekar på den ännu opublicerade Pages-adressen; använd den lokala appen tills publiceringen är klar.

Tape använder port **47812**, header `X-Logsync-Tape`, menynamnet **LST**, supportmappen `~/Library/Application Support/Logsync Tape` och loggen `~/Library/Logs/LogsyncTape.log`. Webbläsarnycklar har prefix `lst.`, ntfy-kanaler `lstape-` och cachen `logsync-tape-v1`.

Whisper-modellen delas via `~/Library/Application Support/Logsync/models`. Forken flyttar ingen modell och dess avinstallation raderar bara Tapes egna filer. Originalets app, supportmapp och port 47811 är separata.

Transkribering väljs i exportfönstret. Ange talarnamn för ljudkanalerna och välj kamerafiler. Transkriptet vävs in med loggen efter tidskod. Dagens flerpersonsupplägg kräver att rätt talare anges för de kanaler som transkriberas; webbgränssnittet har fortfarande två kanalnamnsfält.

## Utveckling och tester

```sh
npm ci
npx playwright install chromium
node tests/run.js
python3 helper/build-zip.py --check
```

Playwright är en lokal utvecklingsdependency. Testerna använder Chromium, en lokal ntfy-kopia, den riktiga HTTP-hjälptjänsten utan Whisper-jobb och en simulerad transkriberingstjänst. De gör inga externa API-anrop. Verklig kameraavläsning och Whisper på kameramaterial behöver kontrolleras med inspelningsutrustningen.

Efter varje ändring i `helper/`:

```sh
python3 helper/build-zip.py
```
