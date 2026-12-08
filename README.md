# snaper

Chat-Assistent für **deinen eigenen** Snapchat-Account über Snapchat Web.
Er öffnet neue Snaps, liest neue Nachrichten und antwortet mit realistischen Antwortzeiten.
Das Gespräch läuft in Phasen und führt bei gegenseitigem Interesse zu einem Treffen,
zum Beispiel einem Spaziergang. Die Antworten schreibt Claude Code.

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
| `npm run watch` | **Bot**: bemerkt Snaps/Chats, plant realistische Antwortzeit, antwortet |
| `npm run watch -- "Max"` | Nur diesen Chat sofort bearbeiten |
| `npm run sim -- "Lena"` | **Simulator ohne Browser**: du spielst Lena, der Bot antwortet |
| `npm run status` | Phase pro Chat, Pausen, geplante Antworten |
| `npm run weiter -- "Max" ["So 14 Uhr Stadtwald"]` | Pause aufheben, optional Treffen eintragen |
| `npm run dashboard` | **Cockpit** im Browser: http://127.0.0.1:4777 |

## Cockpit

`npm run dashboard` läuft neben `npm run watch` und zeigt live (alle 3 s):

- ob der Bot läuft und was er gerade tut (Lebenszeichen in `state/state.json`)
- welche Chats wer dran hat: 🙋 du (Übergabe), ⏰ Bot antwortet um …, ⏳ wartet auf Antwort, 💭 unbeantwortet
- Verlauf, Phase, wie weit der Bot gerade gehen darf und was bis zum Treffen noch fehlt
- Live-Log (`state/bot.log` + `state/events.log`)

Ändern kannst du dort: Antwortzeit (jetzt / später / gar nicht), Phase, Notizen, Pause, Treffen,
sowie `persona.md`, `playbook/gespraech.md`, `einstellungen.json` und `hooks.json`.
Der Bot übernimmt Einstellungen beim nächsten Durchlauf, „Jetzt antworten“ weckt ihn sofort.
Das Cockpit lauscht nur auf 127.0.0.1.

## Wie der Bot antwortet

```
neue Nachricht ─► Antwortzeit planen ─► (warten) ─► Chat öffnen + lesen ─► Claude entscheidet
                  Schlaf/Arbeit,                                            │
                  Tempo spiegeln,                     harte Phasen-Regeln ◄─┤
                  „live“-Modus                        Hooks (filtern, blocken, ersetzen)
                                                                            │
                                         tippen + senden ◄── reply ─────────┤
                                         .md aktualisieren   wait  → nichts │
                                                             handoff → Pause + Mitteilung an dich
```

**Antwortzeiten** (`src/conversation/schedule.ts`): Der Chat wird erst zur geplanten
Zeit geöffnet, vorher steht also nicht „Geöffnet“. Schreibt ihr gerade schnell hin
und her, antwortet er nach 20 Sekunden bis wenigen Minuten. Sonst übernimmt er grob
das Tempo des Gegenübers (2 Minuten bis 3 Stunden). Manchmal sieht er eine Nachricht
auch erst Stunden später. Nachts und zu den eingetragenen Arbeitszeiten antwortet er nie.

**Phasen** (`playbook/gespraech.md` + `src/conversation/phases.ts`):

1. Einstieg → 2. Kennenlernen → 3. Vertiefen → 4. Andeuten → 5. Vorschlagen (Spaziergang) → 6. Planen → 7. Vereinbart

Der Leitfaden für Claude steht in `playbook/gespraech.md` und lässt sich frei anpassen.
Unabhängig davon prüft der Code harte Regeln:
- Andeuten erst nach mindestens 20 Nachrichten vom Gegenüber an mindestens 2 Tagen.
  Vorschlagen erst, nachdem angedeutet wurde.
- Höchstens eine Phase weiter pro Antwort.
- Nach einer Absage zurück auf Phase 3, 10 Tage Pause. Nach 2 Absagen schlägt
  er von sich aus nie wieder ein Treffen vor.
- Schlägt Claude trotzdem zu früh ein Treffen vor, bekommt es eine Korrektur. Kommt
  wieder ein zu früher Vorschlag, wird nichts gesendet.

**Übergabe an dich** (Chat wird pausiert, du bekommst eine Mitteilung auf dem Mac):
- Ein konkreter Termin steht. Du musst ja hingehen, also bestätigst du selbst; ein
  Antwortvorschlag liegt bei.
- Jemand fragt, ob ein Bot schreibt.
- Ernste Themen, oder Hinweise, dass die Person minderjährig ist.
- Ein Hook hat blockiert, z. B. weil eine Formulierung nach KI klingt.

Danach antwortest du selbst im Browser und setzt den Bot mit `npm run weiter -- "Name"` fort.

## Dateien, die du pflegst

| Datei | Inhalt |
|---|---|
| `persona.md` | Wer du bist, wie du schreibst, wann/wo du Zeit hast (Vorlage: `persona.beispiel.md`) |
| `playbook/gespraech.md` | Gesprächsleitfaden + Phasen |
| `chats/<name>.md` | Pro Chat: Notizen (du + Bot), Status (Bot), Verlauf (Bot) |
| `einstellungen.json` | Zeiten, Schwellen, Modell, Dry-Run (Vorlage: `einstellungen.beispiel.json`) |
| `hooks.json` | Eigene Hook-Befehle (Vorlage: `hooks.beispiel.json`) |

## Claude Code als Antwort-Schreiber

Die Antworten schreibt Claude Code über `claude -p`. Dafür reicht dein normaler Claude-Login,
ein API-Key ist nicht nötig. Der Aufruf läuft mit eigenem Systemprompt, ohne Tools, ohne
MCP-Server und ohne Settings-Dateien. Mit dem Standard-Kontext von Claude Code kostete ein
Aufruf im Test 0,70 $, so sind es etwa 0,02–0,03 $ pro Antwort.
Das Modell stellst du in `einstellungen.json` mit `"model": "sonnet"` oder `"opus"` ein.
`"responder": "manual"` heißt: Du tippst die Antworten selbst im Terminal.

Zum Ausprobieren ohne Senden: `SNAPER_DRY_RUN=1 npm run watch`.

## Hooks

Ereignisse: `message:received`, `decision`, `before:send`, `sent`, `snap:viewed`,
`phase:changed`, `handoff`.

- **TypeScript**: `hooks.on("before:send", (p) => ({ messages: [...] }))` in `src/app.ts`.
- **Externe Befehle** in `hooks.json` funktionieren wie Claude-Code-Hooks: Der Befehl
  bekommt das Ereignis als JSON über stdin. Exit 2 blockiert (stderr ist der Grund),
  `{"messages": [...]}` auf stdout ersetzt die Nachrichten. Beispiel: `hooks/kein-doppeltes-haha.mjs`.

Eingebaut sind diese Hooks:
- Gedankenstriche und typografische Anführungszeichen werden geglättet.
- Mehrere Nachrichten werden manchmal zu einer zusammengefasst.
- Nachrichten, die nach KI klingen, werden blockiert.
- Bei einer Übergabe kommt eine Mitteilung auf dem Mac.
- Alles wird nach `state/events.log` protokolliert.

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

Reihenfolge zum Testen: `sim` (ganz ohne Browser) → `chats` → `read` → `send` → `SNAPER_DRY_RUN=1 npm run watch` → `watch`.

## Aufbau

```
src/
  browser.ts            Verbindung zu deinem Chrome (CDP)
  snapchat/selectors.ts ALLE Selektoren an einer Stelle (+ selectors.json)
  snapchat/client.ts    Bedienung: Liste, Chat öffnen, Snap ansehen, lesen, senden + Kontrolle
  human/timing.ts       Lese-/Denk-/Tippzeiten, Aufteilen in mehrere Nachrichten
  human/typing.ts       Tippen Zeichen für Zeichen
  memory/chatStore.ts   chats/<name>.md: Notizen + Verlauf, Erkennen neuer Nachrichten
  conversation/engine.ts   Gehirn: neue Nachrichten → Entscheidung → Regeln → Hooks → senden
  conversation/phases.ts   Phasen + harte Regeln
  conversation/schedule.ts Antwortzeiten (Schlaf, Busy, Spiegeln, live)
  conversation/state.ts    Warteschlange geplanter Antworten (state/state.json)
  reply/responder.ts       Schnittstelle + Terminal-Responder
  reply/claudeCode.ts      Claude Code (claude -p, JSON-Schema)
  reply/prompt.ts          System- und Chat-Prompt
  hooks/bus.ts             Hook-System (TS + Shell)
  hooks/builtin.ts         eingebaute Hooks
  app.ts                   setzt alles zusammen – hier Module tauschen
  bot.ts                   Snapchat-Bot: scannen → planen → fällige Chats beantworten
  dashboard.ts/.html       Cockpit: Übersicht + Bearbeiten im Browser
  sim.ts                   Simulator im Terminal
  cli.ts                   Befehle
```

## Chat-Dateien

`chats/<name>.md` wird automatisch angelegt (Vorlage: `chats/_vorlage.md`).
Den Abschnitt **Notizen** füllst du selbst aus, der Bot ergänzt dort neue Fakten. **Status** und
**Verlauf** pflegt der Bot. Chat-Dateien sind per `.gitignore` vom Repo ausgeschlossen.

## Tests

```bash
npm test          # Unit-Tests + Ende-zu-Ende gegen nachgebaute Seite (braucht Chrome/Chromium; CHROME_PATH setzen)
npm run typecheck
```
