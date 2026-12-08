#!/usr/bin/env bash
# Startet dein Chrome mit eigenem Snaper-Profil und Remote-Debugging-Port.
# Benutze dieses Fenster ganz normal (einmal bei Snapchat Web einloggen) –
# Cookies und Login bleiben im Profil gespeichert.
#
# Hinweis: Seit Chrome 136 geht Remote-Debugging nicht mehr mit dem
# Standardprofil, daher ein eigenes Profilverzeichnis.
set -euo pipefail

PORT="${SNAPER_CDP_PORT:-9222}"
PROFILE="${SNAPER_PROFILE_DIR:-$HOME/.snaper/chrome-profile}"
URL="${SNAPER_URL:-https://www.snapchat.com/web}"
mkdir -p "$PROFILE"

# Läuft schon? Dann nicht doppelt starten – immer dieselbe Instanz, dasselbe Profil.
if curl -fs "http://127.0.0.1:$PORT/json/version" >/dev/null 2>&1; then
  echo "Chrome läuft schon auf Port $PORT – wird weiterbenutzt."
  exit 0
fi

case "$(uname -s)" in
  Darwin) CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" ;;
  Linux)  CHROME="$(command -v google-chrome || command -v chromium || command -v chromium-browser)" ;;
  *)      CHROME="/c/Program Files/Google/Chrome/Application/chrome.exe" ;;
esac

if [[ ! -x "$CHROME" ]]; then
  echo "Chrome nicht gefunden: $CHROME" >&2
  exit 1
fi

echo "Starte Chrome (Profil: $PROFILE, Port: $PORT)…"
"$CHROME" --remote-debugging-port="$PORT" --user-data-dir="$PROFILE" \
  --no-first-run --no-default-browser-check \
  --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows \
  "$URL" >/dev/null 2>&1 &
echo "Läuft. Jetzt in einem zweiten Terminal z. B.:  npm run chats"
