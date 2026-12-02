#!/bin/bash
# Kör menyradsappen. Startas av startfilen, eller direkt i Terminal vid felsökning.
# Python och paket ligger separat. Whisper delas med originalet och flyttas aldrig:
#   ~/Library/Application Support/Logsync Tape
# Avinstallera tar bara bort forkens egna filer; den delade modellen behålls.
# Alltid som Apple silicon: startas vi via Rosetta (Intel-läge) skulle Intel-versioner installeras,
# och Whisper-paketet (MLX) finns bara för Apple silicon.
if [ "$(sysctl -n hw.optional.arm64 2>/dev/null)" = "1" ] && [ "$(uname -m)" != "arm64" ]; then
  exec /usr/bin/arch -arm64 /bin/bash "$0" "$@"
fi
RES="$(cd "$(dirname "$0")" && pwd)"
SUPPORT="$HOME/Library/Application Support/Logsync Tape"
export HF_HOME="$HOME/Library/Application Support/Logsync/models"            # Whisper och andra modeller
export UV_CACHE_DIR="$SUPPORT/cache"         # Python-paket
export UV_PYTHON_INSTALL_DIR="$SUPPORT/python"
export HF_HUB_DISABLE_TELEMETRY=1
export PATH="$SUPPORT/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
mkdir -p "$SUPPORT"
echo "=== $(date) start ==="
if [ ! -x "$SUPPORT/bin/uv" ]; then   # egen uv i Tape-mappen, så att Avinstallera tar bort den
  osascript -e 'display notification "Installerar första gången – tar några minuter" with title "Logsync Tape"'
  curl -LsSf https://astral.sh/uv/install.sh | env UV_INSTALL_DIR="$SUPPORT/bin" UV_NO_MODIFY_PATH=1 sh || {
    osascript -e 'display dialog "Kunde inte installera. Kontrollera internetanslutningen." buttons {"OK"} with title "Logsync Tape"'; exit 1; }
fi
exec uv run --python 3.12 --with rumps --with mlx-whisper --with numpy --with static-ffmpeg --with huggingface_hub \
  python "$RES/menubar.py"
