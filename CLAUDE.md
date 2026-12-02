# Kochassistent – Hinweise für Coding-Agents

Wizard-of-Oz-Prototyp (ZHAW NUI): Tablet-Ansicht `/tablet` + Wizard-Pult `/wizard`, live
synchronisiert über einen Node-WebSocket-Server. Spracherkennung spielt der Wizard; optionaler
Mikrofon-Modus (Web Speech API + `src/logic/keywords.ts`, Quelle `mic-voice`) für Mac-Demos. Kein Capacitor.
Auftrag und Plan: `docs/plan/auftrag-v2.md`, `docs/plan/system-plan.md` (Übergangstabellen 3.4 und
3.4b sind die Spezifikation des Reducers). Mehrere Rezepte (`recipes/*.json`), Import per Link/JSON-LD,
Küchentimer, Zutatenliste per Sprache; T1–T6 laufen immer mit dem Standardrezept.

## Befehle

```bash
npm run dev      # Server + Vite (HMR) auf :5173, PORT=… überschreibt
npm start        # Build + Testbetrieb (mit Service Worker)
npm test         # Vitest: Reducer, Schlüsselwörter, Rezepte/Import, Server (~20 s)
npm run build    # tsc --noEmit + vite build – vor jedem Commit grün
npm run e2e -- http://localhost:5173   # T1–T6 × 3 Modalitäten, braucht laufenden Server + Chrome (~2 min)
```

Mockup der Tablet-Zustände (nur Dev): `/mockup?s=1..6`.

## Architektur

- `src/logic/machine.ts`: reiner Reducer `reduce(state, event)`; Events `HEAR` (Wizard-Klick →
  `pending`), `PROCESS` (Server-Timer), `INPUT` (Touch/Tastatur, sofort, verwirft `pending`),
  `TICK` (Führungsmodus-Uhr), `RESET`. Liest **nie** selbst die Uhr – Zeit kommt aus `event.at`.
- Das aktuelle Rezept steht im Zustand (`state.recipe`), nie als globale Konstante lesen (`RECIPE` = nur
  Standardrezept/Tests). Nur RECIPES/SELECT_RECIPE lesen die Bibliothek (`src/logic/recipe.ts`), die der
  Server aus `recipes/` füllt. Clients bekommen die Rezeptliste als `catalog` in jeder Nachricht.
- `hints(state, now)` ist die einzige Quelle für «So kannst du fragen» (Tablet, Wizard-Spiegel,
  Beispiele in Fehlermeldungen).
- `server/index.ts`: hält den einzigen Zustand, wendet Störungen beim Klick an, setzt genau zwei
  Timer (`pending.until` → PROCESS, `nextTick(state)` → TICK für Führungsmodus und Küchentimer), loggt
  jedes Ereignis, validiert jede Nachricht (Plan Abschnitt 4).
- `server/recipes.ts`: Import per Link nur über `fetchPage` (IP-Prüfung im lookup-Hook, nicht vorher –
  sonst DNS-Rebinding). Alles Importierte geht durch `validateRecipe`; Dateien nie überschreiben.
- Mikrofon: `WebSpeechInput` wird während der eigenen TTS stummgeschaltet (`setMuted`, abort) –
  sonst erkennt die App ihre eigene Ausgabe. `BrowserTTS` hat dafür einen Sicherheits-Timer.
- Clients rendern nur `state` vom Server; Uhrversatz über `now` in der Nachricht (`useServerNow`).
- `src/tablet/TabletView.tsx` ist rein (Props → JSX), `Tablet.tsx` der Container.

## Konventionen

- UI-Texte Deutsch (Schweiz: «ss», Guillemets «…»), Code-Bezeichner Englisch.
- Neue Regel im Reducer = Zeile in Plan 3.4 + Test in `machine.test.ts`.
- Jede Änderung am Nachrichtenformat: Validierung in `validInput`/`control` + Test in `server.test.ts`.
- Neue Log-Spalten nur hinten an `CSV_COLS` anfügen (bestehende Auswertungen).
- Barrierefreiheit nicht abbauen: echte `<button>`, Ziele ≥ 64 px, `aria-live` polite für
  Quittungen / assertive nur für Fehler, `inert` hinter Dialogen, `prefers-reduced-motion`.
- Zeiten nur in `src/config.ts`.

## Stolperfallen

- **Node führt `.ts` direkt aus** (Type Stripping): Importe brauchen die Endung `.ts`, JSON mit
  `with { type: 'json' }`; keine `enum`/`namespace`/Parameter-Properties (`erasableSyntaxOnly`).
- **Keine Komponenten innerhalb von Komponenten definieren**: Tablet und Wizard rendern alle
  250 ms neu; eine innere Komponente wird dann neu eingehängt und verschluckt Klicks. Innere
  Helfer als normale Funktionen aufrufen (`intentBtn(...)`), nicht als `<IntentBtn/>`.
- **Leertaste** ist Pause/Fortsetzen: `keydown` und `keyup` brauchen `preventDefault`, sonst löst
  sie zusätzlich den fokussierten Button aus. Enter auf Buttons ist `click` mit `detail === 0`
  → Quelle `keyboard`.
- Wizard-Kürzel sind aus, solange ein Eingabefeld fokussiert ist; Selects nach Auswahl `blur()`.
- `switch` im Server: jedes `case` mit `break`/`return` (ein fehlendes `break` hat schon einmal
  Aufgaben als Notizen geloggt).
- Grosse Daten (Rezept-Import) über HTTP (`POST /api/recipes`), nicht über den WebSocket (4 KB).
- **Service Worker nur im Build** (`npm start`), nicht in `npm run dev`. Nach Änderungen an der
  App-Hülle `CACHE` in `public/sw.js` hochzählen.
- **Testen übers Netz:** Die LAN-IP ist aus Sandboxen oft nicht erreichbar – headless über
  `localhost` testen; die Tablet-URL mit IP prüft das Team auf dem echten Gerät.
- HTTPS nur, wenn `certs/cert.pem` + `certs/key.pem` existieren (mkcert). `certs/` ist
  gitignored – **nie** `rootCA-key.pem` teilen oder committen.
- `ws` mit `maxPayload` 4 KB: jeder Socket braucht einen `error`-Handler, sonst beendet eine zu
  grosse Nachricht den Server.
- Server-Testbetrieb: `node server/index.ts --no-static` mit `PORT=0` (freier Port, wird
  ausgegeben) und `LOG_DIR=…`; bindet nur an 127.0.0.1, ohne TLS.
