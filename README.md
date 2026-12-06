# snaper

Chat-Assistent für **deinen eigenen** Snapchat-Account über Snapchat Web.
Er öffnet neue Snaps, liest neue Nachrichten und schreibt Antworten in einem
natürlichen Tempo. Pro Chat gibt es eine Markdown-Datei mit Notizen und Verlauf.

> Automatisierung verstößt gegen die Nutzungsbedingungen von Snapchat.
> Nutzung auf eigenes Risiko und nur für den eigenen Account.

## Einrichtung (Mac)

```bash
npm install
npm run chrome        # startet Chrome mit eigenem Profil + Debug-Port 9222
```

Im geöffneten Chrome **einmal von Hand bei Snapchat Web einloggen**. Das Profil
liegt in `~/.snaper/chrome-profile`, Login und Cookies bleiben dort erhalten.
Dieses Chrome-Fenster benutzt du einfach weiter wie einen normalen Browser.
snaper verbindet sich nur damit und startet keinen eigenen Browser.

## Befehle

| Befehl | Was passiert |
|---|---|
| `npm run inspect` | Analysiert die Seite → `debug/<zeit>/` (Screenshot, HTML, ARIA, Report) |
| `npm run chats` | Chatliste mit 📸 neuem Snap / 💬 neuem Chat |
| `npm run read -- "Max"` | Chat öffnen, sichtbare Nachrichten ausgeben |
| `npm run send -- "Max" "hey 👋"` | Nachricht tippen und senden (`\n` = neue Nachricht) |
| `npm run watch` | Dauerschleife: Snaps ansehen, neue Chats beantworten (du tippst die Antwort im Terminal) |
| `npm run watch -- "Max"` | Nur diesen Chat einmal bearbeiten |

## Erster Start: Selektoren prüfen

Die Standard-Selektoren in `src/snapchat/selectors.ts` sind Startwerte und
**noch nicht gegen die echte Snapchat-Seite geprüft**. So kalibrierst du sie:

1. In Chrome einen Chat öffnen.
2. `npm run inspect` → `report.txt` zeigt pro Selektor ✅/❌ und alle Eingabefelder.
3. Was nicht passt, in `selectors.json` überschreiben (ohne Code-Änderung):

```json
{
  "messageInput": ["div[contenteditable=\"true\"][aria-label*=\"Chat\"]"],
  "chatListItem": ["[role=\"listitem\"]"]
}
```

Reihenfolge zum Testen: `chats` → `read` → `send` → `watch -- "Name"` → `watch`.

## Aufbau

```
src/
  browser.ts            Verbindung zu deinem Chrome (CDP)
  snapchat/selectors.ts ALLE Selektoren an einer Stelle (+ selectors.json)
  snapchat/client.ts    Bedienung: Liste, Chat öffnen, Snap ansehen, lesen, senden + Kontrolle
  human/timing.ts       Lese-/Denk-/Tippzeiten, Aufteilen in mehrere Nachrichten
  human/typing.ts       Tippen Zeichen für Zeichen
  memory/chatStore.ts   chats/<name>.md: Notizen + Verlauf, Erkennen neuer Nachrichten
  reply/responder.ts    WAS geantwortet wird – austauschbar (heute: du im Terminal)
  bot.ts                Ablauf: Snaps → Chats → lesen → antworten
  cli.ts                Befehle
```

Die Antwortlogik ist ein eigenes Modul (`Responder`). Später kann dort z. B.
ein Sprachmodell stehen, das die **Notizen** aus `chats/<name>.md` als Kontext
bekommt. Der Rest bleibt dabei gleich.

## Chat-Dateien

`chats/<name>.md` wird automatisch angelegt (Vorlage: `chats/_vorlage.md`).
Den Abschnitt **Notizen** füllst du selbst aus, **Verlauf** wird automatisch
angehängt. Chat-Dateien sind per `.gitignore` vom Repo ausgeschlossen.

## Tests

```bash
npm test          # Unit-Tests + Ende-zu-Ende gegen nachgebaute Seite (braucht Chrome/Chromium; CHROME_PATH setzen)
npm run typecheck
```
