#!/bin/bash
# Installerar Logsync Tape-appen på en Mac:
#   curl -fsSL https://philipatspoon.github.io/logsync-tape/install.sh | bash
#
# Appen byggs här på datorn (med osacompile) i stället för att laddas ner färdig.
# En app som skapats lokalt räknas inte som nedladdad, så macOS spärrar den inte
# på datorer som bara tillåter appar från App Store och kända utvecklare.
set -euo pipefail
BASE="https://philipatspoon.github.io/logsync-tape"
SUPPORT="$HOME/Library/Application Support/Logsync Tape"
CODE="$SUPPORT/app"                         # Python-koden och startskripten
APP="$HOME/Applications/Logsync Tape.app"         # appen du dubbelklickar på
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT

[ "$(uname)" = "Darwin" ] || { echo "Logsync Tape-appen fungerar bara på Mac."; exit 1; }

# Avinstallera:  curl -fsSL https://philipatspoon.github.io/logsync-tape/install.sh | bash -s -- --avinstallera
if [ "${1:-}" = "--avinstallera" ]; then
  pkill -f "Logsync Tape/app/menubar.py" 2>/dev/null || true; pkill -f "Logsync Tape.app/Contents/Resources/menubar.py" 2>/dev/null || true
  du -sh "$SUPPORT" 2>/dev/null | awk '{print "• Tar bort "$1" i '"'"'"$2" "$3" "$4"'"'"'"}' || true
  rm -rf "$SUPPORT" "$APP" "$HOME/Library/Logs/LogsyncTape.log"
  rm -rf "/Applications/Logsync Tape.app" 2>/dev/null || true
  [ -e "/Applications/Logsync Tape.app" ] && echo "  Dra /Applications/Logsync Tape.app till papperskorgen i Finder."
  echo "Logsync Tape är avinstallerat. Manus och loggar i webbläsaren påverkas inte."
  exit 0
fi
echo "• Hämtar Logsync Tape …"
curl -fsSL -o "$TMP/logsync.zip" "$BASE/Logsync-Tape-app.zip"
ditto -x -k "$TMP/logsync.zip" "$TMP/u"

echo "• Lägger koden i $CODE"
pkill -f "Logsync Tape/app/menubar.py" 2>/dev/null || true
# Rensa Intel-versioner som kan ha installerats av en tidigare start via Rosetta
for d in "$SUPPORT/bin" "$SUPPORT/python"; do
  if [ -d "$d" ] && file -b "$d"/*/bin/python3* "$d"/uv 2>/dev/null | grep -q "x86_64" && ! file -b "$d"/*/bin/python3* "$d"/uv 2>/dev/null | grep -q arm64; then rm -rf "$d"; fi
done
rm -rf "$CODE"; mkdir -p "$CODE"
cp "$TMP/u/Logsync Tape.app/Contents/Resources/"* "$CODE/"
chmod 755 "$CODE/"*.sh

echo "• Bygger appen i $APP"
mkdir -p "$HOME/Applications"; rm -rf "$APP"
cat > "$TMP/Logsync Tape.applescript" <<'AS'
on run
	startLogsyncTape()
end run
on open location theURL
	startLogsyncTape()
end open location
on startLogsyncTape()
	set s to POSIX path of (path to home folder) & "Library/Application Support/Logsync Tape/app/start.sh"
	do shell script "/bin/bash " & quoted form of s & " >/dev/null 2>&1 &"
end startLogsyncTape
AS
osacompile -o "$APP" "$TMP/Logsync Tape.applescript"
P="$APP/Contents/Info.plist"; PB=/usr/libexec/PlistBuddy
# Sätter ett värde oavsett om nyckeln redan finns (osacompile skapar olika nycklar i olika macOS-versioner)
plset(){ $PB -c "Set :$1 $3" "$P" 2>/dev/null || $PB -c "Add :$1 $2 $3" "$P"; }
plset CFBundleIdentifier string app.logsync-tape.launcher
plset CFBundleName string "Logsync Tape"
plset LSUIElement bool true
$PB -c "Delete :CFBundleURLTypes" "$P" 2>/dev/null || true
$PB -c "Add :CFBundleURLTypes array" -c "Add :CFBundleURLTypes:0 dict" \
    -c "Add :CFBundleURLTypes:0:CFBundleURLName string app.logsync-tape.launcher" \
    -c "Add :CFBundleURLTypes:0:CFBundleURLSchemes array" \
    -c "Add :CFBundleURLTypes:0:CFBundleURLSchemes:0 string logsync-tape" "$P"
# Bara Apple silicon-delen av startprogrammet: annars kan macOS köra det via Rosetta och varna för Intel-appar
if [ "$(sysctl -n hw.optional.arm64 2>/dev/null)" = "1" ]; then
  lipo "$APP/Contents/MacOS/applet" -thin arm64 -output "$TMP/applet" 2>/dev/null && mv -f "$TMP/applet" "$APP/Contents/MacOS/applet" && chmod 755 "$APP/Contents/MacOS/applet"
  $PB -c "Delete :LSArchitecturePriority" "$P" 2>/dev/null || true
  $PB -c "Add :LSArchitecturePriority array" -c "Add :LSArchitecturePriority:0 string arm64" "$P"
fi
codesign --force --deep -s - "$APP" 2>/dev/null || true      # lokal signatur efter ändringen
xattr -dr com.apple.quarantine "$APP" 2>/dev/null || true
LSREG=/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister
[ -x "$LSREG" ] && "$LSREG" -f "$APP" || true                 # så att logsync-tape:// hittar den här appen

if [ -e "/Applications/Logsync Tape.app" ]; then
  echo "• Tar bort den gamla appen i Program …"
  rm -rf "/Applications/Logsync Tape.app" 2>/dev/null || echo "  Gick inte från Terminal – dra /Applications/Logsync Tape.app till papperskorgen i Finder."
fi

echo "• Startar Logsync Tape"
open "$APP"
echo
echo "Klart. Om några sekunder syns LST i menyraden."
echo "Appen ligger i Program-mappen i din hemmapp (~/Applications) och kan startas därifrån eller från webbläsaren."
echo "Logg: tail -n 30 ~/Library/Logs/LogsyncTape.log"
echo "Python och paket för Logsync Tape hamnar i: $SUPPORT"
echo "Avinstallera: LST-menyn → Avinstallera Logsync Tape, eller: curl -fsSL $BASE/install.sh | bash -s -- --avinstallera"
