# Fork-karta: Logsync utan prompter

Skriven 2026-12-01, före ombyggnaden. Ingen kod är ändrad ännu.

## Bakgrund

Den här mappen är en klon av github.com/philipatspoon/logsync. Git-remoten heter `upstream`, och forken har ingen egen GitHub-repo ännu. Philip och en kollega ska bygga om Logsync för en inspelning torsdag 3/12 i ett nytt projekt med ett annat upplägg.

**Ska finnas kvar:**
- logg mot kamerans tidskod
- synk via mobil eller kamera
- taggar och kommentarer
- transkribering via Logsync-appen (Mac)
- export till Claude

**Ska bort:** prompterfunktionen, alltså värdskärmen och frågorna som visas för programledaren.

Forken ska kunna köras på samma dator som originalet utan att de krockar.

## Översikt över repot

- `index.html` (2 319 rader) är hela webbappen. Samma fil öppnas på tre sätt via URL-hashen:
  - operatörsvy (ingen hash)
  - värdskärm (`#display`)
  - mobilsida (`#phone&s=<session>&f=<fps>`)

  Se `MODE` på rad cirka 408 och boot-koden längst ned.
- `sw.js` är service workern som gör att den publicerade versionen startar utan nät.
- `install.sh` bygger appen för menyraden lokalt med osacompile och lägger den i `~/Applications/Logsync.app`. Koden kopieras till `~/Library/Application Support/Logsync/app`.
- `helper/Logsync.app/Contents/Resources/` är hjälpappen (Python, körs med `uv`):
  - `menubar.py` är menyraden (rumps)
  - `logsync_helper.py` är den lokala HTTP-tjänsten på 127.0.0.1:47811, med `/status`, `/job`, `/quit`, `/cancel`, `/brand`, `/pick`, `/describe` och `/transcribe`
  - `transkribera.py` kör ffprobe, ffmpeg och mlx-whisper, en ljudkanal per talare
  - `branding.py` hämtar logotyp, färger och typsnitt från en webbplats
  - `run.sh` och `start.sh`
- `helper/build-zip.py` packar `Logsync-app.zip`. Skriptet måste köras efter ändringar i `helper/`.
- `tests/run.js` innehåller Playwright-testerna (`node tests/run.js`). De använder lokala kopior av ntfy och av en webbplats, och en låtsad hjälptjänst.

## 1. Vad som hör till vad

### Ren prompter, kan tas bort

- **Värdskärmen:** `initDisplay`, scenritningen (`stageHTML`, `renderStage`, `fitStage`, `transitionMode`, `updateCue`, `tickStage`) och `openDisplay`/`displayUrl`.
- **Kanalen mellan operatör och värdskärm:** `broadcast()`, `viewModel()`, `onUp()`, `BroadcastChannel('vh-sync')`, localStorage-nyckeln `vh.vm.v1` och meddelandena `vh:vm`, `vh:hello`, `vh:ping` och `vh:key`.
- **Styrningen av värdskärmen:**
  - snabbmeddelanden (tangent 1–9, `sendCue`, `clearCue`, `settings.cues`, `cueSeconds`)
  - standby (B, `toggleBlackout`)
  - bakgrund för värden (I, `toggleInfo`)
  - textstorlek per kort (−/+, `cardSize`)
  - "visa nästa" (N)
  - spegling, accentfärg (`ACCENTS`) och etiketter på svenska/engelska (`HOST_LABELS`)
  - förhandsvisning av följdfrågan och animationer
- **Branding och typsnitt:** används bara på värdskärmen och i sidhuvudet. Det gäller `getBrand`/`loadBrand`/`saveBrand`, `vh.brand.v1`, `vh.fonts.v1`, `applyFonts` och brandingdelen i inställningarna (`brandFetch` m.fl.). I hjälpappen hör `branding.py` och endpointen `/brand` hit.
- **Inspelningstimern (T):** visas på värdskärmen. Den kan behållas om operatören vill ha den.

### Logg, synk, transkribering och export (behålls)

- **Logg:** `toggleRec`, `addEntry`, `logTag` (Shift+1–9, `settings.logTags`), kommentarer (C, `noteCtx`), `renderLog` och `renderLogMeta`. Varje klipp har sin egen synk (`clipSync`, `retimeClip`). Det fungerar med både Free Run och Rec Run.
- **Tidskodsmatte:** `FPS`, `parseTC`, `framesToTC`, `camFrames`, `resolveSync`, `tcAt` och `tcWith`.
- **Synkfönstret (`openSync`):** avläsning via webbkameran med OCR (Tesseract från jsdelivr), manuell synk, klockslag och mätning av kamerans fördröjning (`calibrate`). Fördröjningen kan mätas mot den stora tidskoden i synkfönstret (`#syCal`), så den fungerar utan värdskärm.
- **Mobilsynk:** QR-koden, `makeSyncCode`/`readSyncCode` (koden på 7 tecken), `relayListen`/`relaySend` via ntfy och `initPhone` (mobilsidan).
- **Transkribering:** `tt`, `startHelper` (via `logsync://start`), `ttRender`, `ttPoll` och `ttAction`. Transkriptet sparas i `epLog().transcript` och flätas in i exporten.
- **Export:** `buildMarkdown` (underlaget till Claude/ChatGPT med instruktion i steg), `buildCsv`, `openExport` och backup (`exportJson`/`importJson`).

## 2. Var de sitter ihop

| Ställe | Hur hårt | Kommentar |
|---|---|---|
| `commit()` → `autoLog()` | **Hårt** | Varje steg i manuset (byte av kort eller visad följdfråga) loggar `card`- eller `reveal`-rader under REC. Det är hela mekanismen bakom "tid på skärm per fråga". |
| `addEntry()` | **Hårt** | Varje rad stämplas med aktuellt kort: `cardId`, `card` (sammanfattning) och `section`. |
| `buildMarkdown()` | **Mycket hårt** | Exporten är byggd runt manuset: frågenummer F1…Fn, segment per kort från `card`-raderna, ⚠-varningen för taggar inom 20 s efter ett frågebyte, Premiere-bins från sektionsnamnen och gästnamnet från episoden. Instruktionstexten säger att "loggen visar vad som stod på värdens skärm". |
| Datamodellen | Medel | `data.episodes[]` → `{title, guest, guestTitle, sections[] → cards[]}`. Loggarna lagras per episod-id: `logs[epId] = {clips, entries, notes, transcript}`. |
| `handleKey()` | Lätt | Loggens tangenter (R, C, Shift+1–9) och prompterns ligger i samma switch. Lätt att dela upp. |
| Transkriberingen | Lätt | Kanalnamnen hämtas från `settings.ttHost`/`settings.hostName` och episodens gäst (`ttGuestName`). Hjälpappen skriver `<Gäst>_transkript.md/json` bredvid kamerafilen. |
| Kalibreringen | Lätt | `live.calib` går via `commit()`/`broadcast()` men har ett eget fönster i synkfönstret. |
| Backup | Lätt | Tar med branding och typsnitt, som försvinner. |

## Öppet beslut: 2(a) eller 2(b)

Utan prompter behövs ett beslut om manus och körschema:

- **2(a) Behåll körschemat bara för operatören.** Man stegar fortfarande med piltangenterna, och autologgen och exporten fungerar som i dag. Värdskärmen och allt som bara hör till den försvinner. Det är **mycket mindre jobb**.
- **2(b) Ta bort manuset helt.** Loggen blir fri med REC, taggar och kommentarer mot tidskoden. Då behöver `addEntry` sluta koppla rader till kort, och `buildMarkdown` behöver skrivas om till ett tidskodsbaserat underlag i stället för frågebaserat. Editorn, parsern och importen från Google Docs kan också tas bort.

Philip har inte bestämt sig ännu. Beslutet avgör hur mycket av exporten och testerna som måste skrivas om.

## 3. Det här måste få nya namn för att forken ska kunna leva bredvid originalet

### Viktigast: Pages-URL och origin

Om forken publiceras som `philipatspoon.github.io/<nytt-namn>/` får den **samma origin** som originalet (`philipatspoon.github.io`). Då händer tre saker:

- **localStorage delas.** Alla `vh.*`-nycklar krockar, och forken skulle läsa och skriva originalets manus, loggar och inställningar.
- **Cachen krockar.** Service workerns scope följer sökvägen och blir därför separat, men CacheStorage delas per origin. Båda kallar cachen `logsync-v2`. `activate` i `sw.js` raderar alla cacher som inte heter som den egna, så med ett nytt cachenamn utan andra ändringar skulle de två apparna radera varandras cacher. Byt namn **och** begränsa raderingen till det egna prefixet, t.ex. bara nycklar som börjar på det nya namnet.
- **BroadcastChannel `vh-sync` delas.** Två öppna appar pratar med varandra.

Lösningen är nytt prefix på alla nycklar, nytt cachenamn med prefixbegränsad radering och ny kanal. Alternativet är ett annat GitHub-konto eller en egen domän, vilket ger en egen origin.

### Tabell över nya namn

| Vad | Nu | Var det står |
|---|---|---|
| localStorage | `vh.data.v1`, `vh.live.v1`, `vh.settings.v1`, `vh.vm.v1`, `vh.log.v1`, `vh.brand.v1`, `vh.fonts.v1`, `vh.phone.v1`, `vh.relay`, `vh.helper`, `vh.brandhint` | `index.html` rad 386–387 (konstanterna `LS_*`), 876 (`vh.phone.v1`), 1392 (`vh.relay`), 1668 (`vh.helper`), 1871–1872 (`vh.brandhint`); `tests/run.js` rad 122, 181 m.fl.; README |
| Meddelandetyper och kanal | `vh:*`, `BroadcastChannel('vh-sync')` | `index.html` rad 407 och `onUp`/`initDisplay` |
| SW-cache | `logsync-v2` (raderar alla andra cacher på samma origin) | `sw.js` |
| ntfy-kanal | `ntfy.sh/vardskarm-<session>`. Sessionen slumpas (12 tecken), så krock är osannolik, men prefixet bör bytas. | `index.html` rad 1413 (`relayListen`) och 1426 (`relaySend`) |
| Pages-URL | `https://philipatspoon.github.io/logsync/` | `index.html` `DEFAULT_SETTINGS.publicUrl` (rad 428); `menubar.py` `DEFAULT_URL`; `install.sh` `BASE`; README; `helper/LÄS MIG.txt` |
| Appnamn | `Logsync.app` i `~/Applications` (och den gamla `/Applications/Logsync.app`) | `install.sh` (`APP`, avinstallationen); `menubar.py` `APPS`; helper `Info.plist` (`CFBundleName`, `CFBundleDisplayName`, `CFBundleExecutable`); `Contents/MacOS/Logsync` |
| Bundle id | `app.logsync.launcher` (appen som install.sh bygger) / `app.logsync.helper` (appen i zip-filen) | `install.sh` (`plset CFBundleIdentifier`, `CFBundleURLName`); `Info.plist` |
| URL-schema | `logsync://start`. Krockar: macOS väljer en av apparna. | `install.sh` (`CFBundleURLSchemes`); `Info.plist`; `index.html` rad 1677 (`startHelper`) |
| **Port** | `127.0.0.1:47811`. Krockar: `start.sh` ser att originalet svarar på `/status` och startar inte forken. | `logsync_helper.py` (`LOGSYNC_PORT`); `start.sh`; `Contents/MacOS/Logsync`; `index.html` rad 1668 (`HELPER`); `menubar.py` (meddelandetexten) |
| Nedladdningsmappen | `~/Library/Application Support/Logsync` (cirka 3 GB: Whisper, Python, paket, uv, koden i `app/`) | `install.sh` (`SUPPORT`, `CODE`, AppleScript-sökvägen); `run.sh`; `logsync_helper.py`; `menubar.py` |
| Loggfil | `~/Library/Logs/Logsync.log` | `start.sh`; `Contents/MacOS/Logsync`; `menubar.py`; `install.sh` |
| pkill/pgrep-mönster | `Logsync/app/menubar.py`, `Logsync.app/Contents/Resources/menubar.py`. Om de inte byts kan originalets installation och avinstallation döda forkens process och tvärtom. | `install.sh`; `start.sh` och `Contents/MacOS/Logsync` (`$RES/...`) |
| ALLOWED_ORIGINS | `https://philipatspoon.github.io` (plus localhost och `null`). Med samma origin svarar båda hjälpapparna båda sidorna. | `logsync_helper.py` |
| `app_url.txt` | i Support-mappen; minns sidans adress för "Öppna Logsync" | `logsync_helper.py` |
| Övrigt | headern `X-Logsync`/`X-Logsync-Page`; env `LOGSYNC_PORT`, `LOGSYNC_APP_URL`; `Logsync-app.zip` (`helperZip()`, `build-zip.py`, `install.sh`); menytexterna "LS", "Öppna Logsync", "Avinstallera Logsync"; `<title>Logsync</title>`; `renderBrandHeader`; namnet i notiser och dialogrutor i `run.sh`; prefixet för tempmappen `logsync_` i `transkribera.py` (ofarligt) | spritt |

### Tips: dela Whisper-modellen

Forken kan dela Whisper-modellen (`mlx-community/whisper-large-v3-turbo`, cirka 1,6 GB) med originalet:
- Peka `HF_HOME` i forkens `run.sh` på originalets `~/Library/Application Support/Logsync/models`, eller på en gemensam plats.
- Då får forkens "Avinstallera" inte radera den platsen.
- Python och paketen (cirka 1,5 GB) kan också delas via `UV_CACHE_DIR`, men det är mindre viktigt.

Observera att `run.sh` redan flyttar modellen från `~/.cache/huggingface` till den egna mappen om den ligger där. Forken får inte "stjäla" originalets modell på samma sätt.

## 4. Testerna

`tests/run.js` har 11 avsnitt:

| Avsnitt | Status vid fork |
|---|---|
| Start och navigering | hänger på manusmodellen (behålls i 2(a), tas bort i 2(b)) |
| Värdskärmen | ren prompter, tas bort |
| Redigering | manusmodellen |
| Import från Google Docs | manusmodellen |
| Tidskodsmatte | behålls |
| Logg och export | behålls, anpassas efter beslutet 2(a)/2(b) |
| Backup, typsnitt och omstart | behålls, utan typsnitt och branding |
| Mobilsidan | behålls |
| Mobilsynk via relätjänsten | behålls (ntfy-prefixet ändras; den lokala kopian av ntfy matchar på `ntfy.sh`) |
| Branding från webbplats | ren prompter, tas bort |
| Transkribering via Logsync-appen | behålls (ny port och nya headernamn) |

Testerna sätter localStorage-nycklarna direkt, t.ex. `vh.settings.v1`, `vh.relay`, `vh.helper` och `vh.data.v1`. De måste få de nya namnen.

## Kort sammanfattning

1. Prompterdelen (värdskärmen, snabbmeddelanden, standby, branding och typsnitt) går att skära bort ganska rent.
2. Loggen sitter hårt ihop med manuset: autologgen vid stegning, kortet som stämplas på varje rad och den frågebaserade exporten. Beslut 2(a) eller 2(b) avgör storleken på jobbet.
3. Med samma Pages-origin krockar localStorage, SW-cachen och BroadcastChannel. Alla nycklar, cachenamnet och kanalen måste få nya namn.
4. Hjälpappen krockar på port, URL-schema, bundle id, appnamn, Support-mapp, loggfil och pkill-mönster. Allt detta måste få nya namn. Whisper-modellen kan delas.
5. Inget är pushat och ingen GitHub-repo är skapad. Forken har bara remoten `upstream`.
