# Systemplan v2 – Kochassistent (Medium-Fidelity-Prototyp)

Grundlage: `docs/plan/auftrag-v2.md` (Auftrag + Antworten A1–E13). Ausgangspunkt ist der
v1-Code auf Branch `prototype`. Gearbeitet wird auf Branch `v2`.

---

## 1. Stack (mit Begründung)

| Teil | Wahl | Begründung |
|---|---|---|
| UI | Vite + React 19 + TypeScript, schlichtes CSS | vom Auftrag vorgegeben; kein UI-Framework, kein Router (2 Pfade per `location.pathname`) |
| Sync | Node-HTTP-Server + `ws` | vom Auftrag vorgegeben; eine einzige Laufzeit-Abhängigkeit neben React |
| Server-Sprache | TypeScript, direkt von Node ≥ 22.18 ausgeführt (Type Stripping) | Server und Clients nutzen **denselben** Reducer (`src/logic/machine.ts`) ohne Build-Schritt und ohne `tsx` |
| Ein Prozess, ein Port | Dev: Vite als Middleware im selben Server; Test: `dist/` statisch | ein Befehl, eine URL fürs Tablet, kein CORS |
| HTTPS | automatisch, wenn `certs/cert.pem` + `certs/key.pem` existieren (A3) | Service Worker und Wake Lock auf dem iPad brauchen einen sicheren Kontext |
| Tests | Vitest | passt zu Vite, keine weitere Konfiguration |
| TTS | `speechSynthesis` hinter `SpeechOutput` | vom Auftrag vorgegeben |
| PWA | Manifest + handgeschriebener Service Worker (~30 Zeilen) | kein Plugin nötig |

Laufzeit-Abhängigkeiten: `react`, `react-dom`, `ws`. Dev: `vite`, `@vitejs/plugin-react`,
`typescript`, `vitest`, `@types/*`. **Keine neuen Abhängigkeiten** gegenüber v1.

Befehle: `npm install && npm start` (Build + Testbetrieb), `npm run dev`, `npm test`, `npm run build`.

---

## 2. Dateistruktur (Änderungen gegenüber v1)

```
docs/plan/auftrag-v2.md        Auftrag + Antworten (neu)
docs/plan/system-plan.md       dieser Plan (neu)
CLAUDE.md                      Befehle, Konventionen, Stolperfallen (neu)
README.md                      überarbeitet (processing, clarify, Störungen, Grenzen)
src/config.ts                  + PROCESS_MS (1000), SLOW_PROCESS_MS (3000) – nur Zeiten
src/data/recipe.json           + clarifyFallback (Zutat-IDs für die Rückfrage ohne Schrittbezug), sonst unverändert
src/logic/machine.ts           erweitert: pending/processing, clarify, QUANTITY_AMBIGUOUS, hints(), Fehlermeldungen
src/logic/machine.test.ts      erweitert: jede Zelle der Tabelle in Abschnitt 3
src/logic/keywords.ts(+test)   ENTFERNT (A2)
src/speech/types.ts            SpeechInput, SpeechOutput (bleibt)
src/speech/WizardInput.ts      bleibt (einzige SpeechInput-Implementierung)
src/speech/WebSpeechInput.ts   ENTFERNT (A2)
src/speech/BrowserTTS.ts       bleibt
src/sync.ts                    Nachrichtentypen angepasst (Abschnitt 4)
src/tablet/Tablet.tsx          Container: Sync, TTS, Tastatur, Wake Lock
src/tablet/TabletView.tsx      reine Ansicht (props → JSX), damit das Mockup dieselbe Ansicht zeigt (neu)
src/tablet/Mockup.tsx          nur im Dev-Modus unter /mockup?s=1..4: je ein fester Zustand in voller Tablet-Grösse (neu)
src/wizard/Wizard.tsx          + QUANTITY_AMBIGUOUS, «Langsame Antwort», Notizfeld, pending-Anzeige; − Auto-Modus, − Taste H
src/main.tsx                   + Route /mockup (nur Dev)
server/index.ts                + pending-Timer, Störung «langsam», dropped/discarded, delayMs, note; − auto;
                               Testmodus: --no-static (kein dist/ nötig), PORT=0 erlaubt, LOG_DIR per Env
server/server.test.ts          Integrationstest: startet den Server als Prozess (Testmodus, Temp-LOG_DIR), steuert ihn per WebSocket (neu)
scripts/e2e.mjs                E2E-Durchläufe T1–T6 × 3 Modalitäten über headless Chrome (DevTools-Protokoll, nutzt nur ws) (neu)
public/                        Manifest, sw.js, Icons (unverändert)
```

---

## 3. Zustandsmodell

### 3.1 Datenmodell

```ts
type Phase = 'reading' | 'working' | 'proposing';
type Active = { kind: 'self'; step } | { kind: 'guided'; step; phase; until: number | null };
type Mode =
  | { kind: 'start' }
  | Active
  | { kind: 'clarify'; question: string; options: string[] /* Zutat-IDs */; resumeTo: Mode; since }
  | { kind: 'paused'; resumeTo: Active; since }
  | { kind: 'confirmCancel'; resumeTo: Mode; since }
  | { kind: 'finished' }
  | { kind: 'cancelled'; lastStep };

interface State {
  mode: Mode;
  pending: { intent; arg?; word: string; since: number; until: number } | null; // = processing(input), B7
  unknownStreak: number;
  feedback: { kind: 'progress' | 'ack' | 'info' | 'error' | 'hint'; text; at } | null;
  say: { text; at } | null;            // Sprachausgabe = Untertitel
  quantity: { id; at } | null;          // Mengen-Einblendung
  undo: { to: Mode; until } | null;     // Rückgängig-Fenster
}
```

`processing(input)` ist **kein eigener Modus**, sondern `pending ≠ null` (B7): Der Modus darunter
bleibt sichtbar, die Führungsmodus-Uhr läuft weiter.

### 3.2 Ereignisse

| Ereignis | Herkunft | Wirkung |
|---|---|---|
| `HEAR(intent, arg, delayMs)` | Wizard-Eingabe (nach Störungs-Umwandlung im Server) | `pending == null` → `pending` setzen, Feedback `progress`; sonst **unverändert** (Server loggt `dropped`) |
| `PROCESS` | Server-Timer bei `pending.until` | `pending.intent` wie eine direkte Eingabe anwenden (Tabelle 3.4), `pending = null` |
| `INPUT(intent, arg)` | Touch / Tastatur | `pending = null` (Server loggt `discarded`, falls etwas wartete), dann Tabelle 3.4 |
| `TICK` | Server-Timer bei `mode.until` | nur Führungsmodus: reading → working → proposing |
| `RESET` | Wizard | Anfangszustand |

Alle Ereignisse tragen den Zeitpunkt `at` (Server-Uhr). Der Reducer liest nie selbst die Uhr.

### 3.3 Empfang, Fortschritt, Ergebnis (Feedback-Ablauf)

| Zeitpunkt | Statusleiste (Mikrofon) | Quittung | Inhalt |
|---|---|---|---|
| Wizard klickt (`HEAR`) | «verarbeitet …» | `progress`: «Gehört: ‹weiter› – verarbeite …» (bei Lärm/UNKNOWN nur «verarbeite …») | unverändert, kein Ergebnis |
| nach 1 s (`PROCESS`), erkannt | «spricht», dann «hört zu» | `ack`, 3 s: «Verstanden: ‹weiter› → Schritt 4» | Ergebnis: «Schritt 4 von 7» |
| nach 1 s, abgelehnt (Regel m) | «spricht» | `info`, 3 s: Problem + nächster Schritt | unverändert |
| nach 1 s, UNKNOWN | «spricht» | `error`: «Das habe ich nicht verstanden. Sag zum Beispiel ‹X› oder ‹Y› – oder tippe unten.» (X, Y aus `hints()`, E11) | unverändert |
| 2. UNKNOWN in Folge | «spricht» | `hint`: «Ich verstehe dich gerade schlecht. Du kannst auch auf die Tasten tippen.» + Touch-Leiste 3× hervorgehoben | unverändert |
| Touch/Tastatur (`INPUT`) | — | direkt `ack`/`info` wie oben | sofort |

`aria-live="polite"`: progress, ack, info. `aria-live="assertive"`: error, hint.

### 3.4 Übergangstabelle (Zustand × Intent → Folgezustand)

Legende: **–** = abgelehnt: Zustand bleibt, `info`-Meldung nennt Problem und nächsten Schritt,
setzt den UNKNOWN-Zähler zurück (Regel m). **Frage** = Rückfrage wird wiederholt (nur angebotene
Antworten gelten). n = aktueller Schritt, N = Anzahl Schritte, k = Zielschritt.
`G(n)` = guided(n, reading). «Phase» = reading oder working.

| Intent \ Zustand | start | self(n) | guided(n, Phase) | guided(n, proposing) | clarify | paused(r) | confirmCancel(r) | finished | cancelled(n) |
|---|---|---|---|---|---|---|---|---|---|
| START | self(1) | – | – | – | Frage | – | Frage | self(1) [k] | self(n) [j, #18] |
| NEXT | self(1) [e] | n<N: self(n+1); n=N: finished | n<N: G(n+1); n=N: finished [g] | wie links (= Bestätigung) | Frage | r (= RESUME) | Frage | – | – |
| BACK | – [m] | n>1: self(n−1); n=1: – | n>1: G(n−1); n=1: – [g] | wie links | Frage | – | Frage | – [m] | – [m] |
| REPEAT | – | bleibt, Schritt vorlesen | bleibt, Schritt vorlesen | bleibt (proposing), Schritt vorlesen | Frage (= Frage nochmal vorlesen) | bleibt, Schritt vorlesen (#17) | Frage | – | – |
| GOTO(k), 1≤k≤N | – [m] | self(k) | G(k) [g] | G(k) | Frage | – | Frage | – [m] | – [m] |
| GOTO(k), k ungültig | – | – | – | – | Frage | – | Frage | – | – |
| QUANTITY(z) | bleibt, Menge | bleibt, Menge | bleibt, Menge | bleibt, Menge | z ∈ Optionen: Menge, → resumeTo (Uhr verschoben); sonst Frage | bleibt, Menge [l] | Frage | bleibt, Menge [l] | bleibt, Menge [l] |
| QUANTITY_AMBIGUOUS | clarify(r=start) | clarify(r=self) | clarify(r=guided) | clarify(r=guided) | Frage | clarify(r=paused) [l] | Frage | clarify(r=finished) [l] | clarify(r=cancelled) [l] |
| PAUSE | – [m] | paused(self n) | paused(guided …) | paused(guided …) | Frage | – («schon pausiert») | Frage | – [m] | – [m] |
| RESUME | – | – | – | – | Frage | r, Uhr verschoben [h] | Frage | – | self(n) [j] |
| GUIDE_ON | G(1) [f] | G(n) | – («schon aktiv») | – («schon aktiv») | Frage | – («zuerst fortsetzen», #19) | Frage | – | – |
| GUIDE_OFF | – | – («steuerst schon selbst») | self(n) | self(n) | Frage | – («zuerst fortsetzen», #19) | Frage | – | – |
| NOT_YET | – | – | – | guided(n, working, until = jetzt + Wartezeit) | Frage | – | Frage | – | – |
| UNDO, Fenster offen | –* | undo.to (guided → G(n), #13) | undo.to (#13) | undo.to (#13) | Frage | –* | Frage | undo.to (#13) | –* |
| UNDO, Fenster zu | – | – | – | – | Frage | – | Frage | – | – |
| CANCEL | – | confirmCancel(self) | confirmCancel(guided) | confirmCancel(guided) | **resumeTo**, Uhr verschoben (verwirft Rückfrage) [C10, h] | confirmCancel(paused) [i] | Frage | – | – |
| YES | – | – | – | = NEXT [b] | Frage | – | cancelled(Schritt von r) | – | – |
| NO | – (Fenster dort nie offen) | Fenster offen: = UNDO [d]; sonst – | dito | = NOT_YET [c] | **resumeTo**, Uhr verschoben [C10, h] | dito | **r**, Uhr verschoben [h] | dito | dito |
| UNKNOWN | bleibt + Fehler | bleibt + Fehler | bleibt + Fehler | bleibt + Fehler | bleibt + Fehler + Frage (zählt, C10) | bleibt + Fehler | bleibt + Fehler + Frage | bleibt + Fehler | bleibt + Fehler |

\* Nicht erreichbar: Das Fenster öffnet sich nur nach einem Schrittwechsel aus self/guided, und
jede weitere Zustandsänderung durch einen Intent (z. B. PAUSE, CANCEL+YES) schliesst es (Regel n).
Kommt UNDO trotzdem, gilt «–».

Querschnittsregeln:
- **UNKNOWN** ändert den Modus nie (auch `pending` wird durch PROCESS normal geleert).
  Zähler +1; ab 2: `hint` statt `error`. Jeder erkannte Intent (auch abgelehnte und «Frage»)
  setzt den Zähler auf 0.
- **Rückgängig-Fenster** (Regel n): wird beim *Ausführen* (PROCESS) eines Schrittwechsels aus
  einer Wizard-Eingabe geöffnet (5 s ab Ausführung), Ziel = Modus vor dem Wechsel.
  **Schrittwechsel** = Wechsel *aus* self/guided in eine andere Schrittnummer oder nach `finished`
  (nicht: start→self(1), finished→self(1), cancelled→self(n), GOTO auf den aktuellen Schritt).
  Jede andere Modusänderung durch einen Intent schliesst es; REPEAT/QUANTITY lassen es offen;
  **Phasenwechsel durch TICK schliessen es nicht** (#12).
  Gültigkeit von UNDO (und NO-als-UNDO) wird am **Klickzeitpunkt** gemessen (`pending.since`,
  #14). UNDO in einen Führungsmodus-Zustand beginnt diesen Schritt neu mit G(n) (#13).
- **Uhr einfrieren** (Regel h, #5): `paused`, `confirmCancel` und `clarify` merken `since`; bei Rückkehr
  wird `guided.until` um die Dauer verschoben. Während dieser Zustände gibt es keinen TICK.
- **clarify-Optionen** (C9): Zutaten des aktuellen Schritts; hat der Schritt < 2 Zutaten oder gibt
  es keinen Schritt (start/finished/cancelled): `clarifyFallback` aus `recipe.json`
  (Beispiel: Kokosmilch, rote Currypaste, Rapsöl). Die Frage wird aus den Zutatennamen erzeugt:
  «Meinst du Kokosmilch, rote Currypaste oder Rapsöl?». Getestet wird die Rückfrage in der
  Übersicht und bei Schritt 6 (Kokosmilch, Zwiebel, Peperoni).
- **Störungen** (#15): werden nur von angenommenen Wizard-Eingaben verbraucht. `dropped` verbraucht
  nichts. Wird eine wartende Eingabe durch Touch/Tastatur `discarded`, wird ihre Störung
  zurückgegeben (Lärm-Zähler +1 bzw. Erkennungsfehler wieder scharf). RESET setzt alle Störungen
  zurück (#20).
- **Grenzfälle explizit getestet:** BACK bei Schritt 1, GUIDE_ON im Führungsmodus, UNDO ausserhalb
  des Fensters, jeder Intent in `confirmCancel` und `clarify`, NEXT in `paused`, NEXT am letzten
  Schritt (self und guided), GOTO ungültig, TICK nach beliebig langer Zeit (schaltet nie weiter als
  bis `proposing`).

### 3.4b Erweiterung v3: Zutatenliste, Timer, Rezeptauswahl

Neu im Zustand: `recipe` (das aktuelle Rezept, Standard «Rotes Curry»), `list` (Zutatenliste offen),
`timers: { no, until, label }[]` (höchstens 5), Modus `choose(options, resumeTo)`. T1–T6 bleiben unverändert: Sie
beginnen in `start` mit dem Standardrezept und benutzen keinen der neuen Intents.

| Intent \ Zustand | start | self(n) / guided(n, …) | paused | clarify, confirmCancel | choose | finished, cancelled |
|---|---|---|---|---|---|---|
| INGREDIENTS | Liste auf, alle Zutaten sprechen | Liste auf, Zutaten des Schritts sprechen (ohne: alle) | wie links | Frage | Frage | Liste auf, alle Zutaten |
| CLOSE | Liste offen: zu; sonst – | dito | dito | Frage | → resumeTo | dito |
| TIMER(min) 1…180 | Timer min | Timer min | Timer min | Frage | Frage | Timer min |
| TIMER (ohne min) | – («Wie lange?») | Timer = Dauer(n)·TIME_FACTOR | wie links | Frage | Frage | – |
| TIMER_STOP(k \| alle \| –) | Timer k bzw. alle stoppen; ohne Nummer: nur bei genau einem Timer, sonst – («Welcher Timer?»); kein Timer: – | dito | dito | Frage | Frage | dito |
| TIMER_LEFT | Restzeit aller Timer sagen; kein Timer: – | dito | dito | Frage | Frage | dito |
| RECIPES | ≥ 2 Rezepte: choose(r = start) | – («Zuerst das Kochen beenden») | – (dito) | Frage | Frage | choose(r) |
| SELECT_RECIPE(k \| id) | Rezept laden → start | – («Zuerst das Kochen beenden») | – (dito) | Frage | gültig: Rezept laden → start; sonst Frage | Rezept laden → start |
| NO / BACK / CANCEL | (wie 3.4) | (wie 3.4) | (wie 3.4) | (wie 3.4) | → resumeTo | (wie 3.4) |
| alle anderen | (wie 3.4) | (wie 3.4) | (wie 3.4) | (wie 3.4) | Frage («Welches Rezept? 1: …») | (wie 3.4) |

Regeln:
- **Liste** bleibt bei Intents ohne Modusänderung offen (Menge, Wiederholen, Timer) und schliesst bei
  jeder Modusänderung (wie die Mengen-Einblendung).
- **Timer** läuft unabhängig vom Modus weiter, auch in Pause, Rückfragen und nach dem Beenden
  (Küchenrealität: der Topf kocht weiter). Jeder TIMER bekommt die kleinste freie Nummer (1…5); ein
  Timer mit gleicher Beschriftung (z. B. zweimal «Timer» im selben Schritt) wird neu gestartet statt
  verdoppelt; ab 5 laufenden Timern wird ein neuer abgelehnt. TIMER lässt das
  Rückgängig-Fenster offen. RESET und Rezeptwechsel stoppen ihn.
- **Rezept laden** (SELECT_RECIPE, Wizard-Steuerung `recipe`) = Anfangszustand des neuen Rezepts:
  Timer, Liste, Menge, Rückgängig zurückgesetzt. Mitten im Kochen nie, damit kein Fortschritt
  verloren geht. RESET bleibt beim aktuellen Rezept.
- **SELECT_RECIPE(k)** zählt in `choose` in dessen Liste, sonst im aktuellen Katalog.
- **UNKNOWN in choose** hängt die Rezeptfrage an (wie bei clarify/confirmCancel).

### 3.5 Führungsmodus-Uhr (TICK)

| Zustand | Bedingung | Folgezustand | Ausgabe |
|---|---|---|---|
| guided(n, reading) | jetzt ≥ until | guided(n, working, until = jetzt + Dauer(n)·TIME_FACTOR) | – |
| guided(n, working) | jetzt ≥ until | guided(n, proposing, until = null) | «Bereit für Schritt n+1?» bzw. am Ende «Bist du mit dem letzten Schritt fertig?» |
| guided(n, proposing) | – | bleibt (wartet immer auf Bestätigung) | – |
| alle anderen | – | bleibt | – |
| (jeder Zustand) | ein Timer mit jetzt ≥ until | Modus bleibt, abgelaufene Timer entfernt, die anderen laufen weiter | «Der Timer … ist abgelaufen!», Feedback `alarm` (assertiv, 15 s sichtbar) |

reading-Dauer = Länge des Vorlesetexts × `READ_MS_PER_CHAR` (Schätzung, im README als Grenze).

### 3.6 «So kannst du fragen» – `hints(state)` (eine Quelle für Tablet, Wizard, Fehlermeldungen)

| Zustand | Hinweise (3–4) |
|---|---|
| start | ‹start› · ‹automatisch› · ‹wie viel Kokosmilch?› |
| self | ‹weiter› · ‹zurück› · ‹wiederholen› · ‹automatisch› |
| self, Rückgängig offen | ‹nein, zurück› · ‹weiter› · ‹wiederholen› |
| guided reading/working | ‹weiter› · ‹wiederholen› · ‹pause› · ‹selbst steuern› |
| guided reading/working, Rückgängig offen | ‹nein, zurück› · ‹weiter› · ‹wiederholen› · ‹selbst steuern› |
| guided proposing | ‹ja› · ‹noch nicht› · ‹selbst steuern› |
| clarify | ‹Kokosmilch› · ‹rote Currypaste› · … · ‹nein› (die Optionen) |
| paused | ‹fortsetzen› · ‹wiederholen› · ‹wie viel …?› · ‹beenden› |
| confirmCancel | ‹ja› · ‹nein› · ‹wiederholen› |
| finished | ‹start› · ‹wie viel …?› · ‹wie viel davon?› |
| cancelled | ‹start› · ‹fortsetzen› · ‹wie viel …?› |

Fehlermeldung (E11): die ersten zwei Hinweise des aktuellen Zustands. `hints(state, now)` braucht
die Zeit, weil das Rückgängig-Fenster ablaufen kann.

### 3.6a Tablet-Darstellung der Rückfragen
- `confirmCancel` und `clarify` sind Dialoge (`role="alertdialog"`, `aria-modal`), Hintergrund
  `inert`, Fokus auf «Nein, weiterkochen» bzw. auf die erste Option.
- `clarify`: ein Button pro Option (Zutatname, sendet `QUANTITY(id)`) und «Nein» (sendet `NO`).
  Tastatur: Tab/Enter, J/N wie im Beenden-Dialog, Esc = Nein.
- Zutatenliste (Button «Zutaten» / Taste Z): jeder Eintrag ist ein `<button>`, der `QUANTITY(id)`
  sendet (Menge wird gesprochen, eingeblendet, mit Quelle touch/keyboard geloggt; #22).
- Modus-Anzeige (Selbst steuern / Führungsmodus aktiv / Pausiert) direkt über dem Schritttext.

### 3.7 Neu in diesem Plan festgelegt – bitte bestätigen

Diese Punkte sind weder im Auftrag noch in A–E geregelt:

1. **Regel m verallgemeinert:** Jeder erkannte Intent ohne Wirkung im aktuellen Zustand (alle «–»
   in 3.4) wird abgelehnt mit Erklärung, nicht als UNKNOWN gezählt.
2. **Feedback-Ablauf 3.3:** Empfang + Fortschritt beim Klick («Gehört: ‹weiter› – verarbeite …»),
   Ergebnis erst nach der Verarbeitung.
3. **Störungen wirken beim Klick:** Erkennungsfehler, Lärm und «langsam» werden bei `HEAR`
   angewendet (also zeigt schon «Gehört: ‹wiederholen›» den Fehler), nicht erst bei `PROCESS`.
4. **UNDO in `confirmCancel`/`clarify` = Frage** (v1 hatte UNDO dort wie NO behandelt). «Nein»
   verwirft die Rückfrage; «Nein, zurück» ist dort keine angebotene Antwort.
5. **`clarify` friert die Führungsmodus-Uhr ein** wie Pause und Beenden-Rückfrage (Regel h
   sinngemäss).
6. **REPEAT in `clarify`/`confirmCancel`** liest die Frage nochmals vor (= «Frage»).
7. **Rückgängig-Fenster beginnt bei der Ausführung**, nicht beim Klick.
8. **TICK während `pending`** wirkt normal (die Uhr läuft weiter, B7).
9. **Wizard-Taste H (manuell «verarbeitet») entfällt**, weil «verarbeitet» jetzt echt aus
   `pending` kommt.
10. **Notiz ohne vorherigen Log-Eintrag** wird als eigener Eintrag `NOTE` gespeichert.
11. **Mockup** = Dev-Route `/mockup?s=1..4`, rendert die echte `TabletView` mit je einem festen
    Zustand in voller Tablet-Grösse (umschaltbar), damit die bestätigte Gestaltung 1:1 im Prototyp
    landet.

Nach der Plan-Prüfung ergänzt (Befunde der Prüfung):

12. **TICK schliesst das Rückgängig-Fenster nicht** (reading → working nach «weiter» im
    Führungsmodus soll Rückgängig nicht vorzeitig beenden).
13. **UNDO in den Führungsmodus** beginnt den Schritt neu mit G(n) (wird nochmals vorgelesen, Uhr
    neu), statt eine abgelaufene Uhr zu übernehmen.
14. **UNDO gilt am Klickzeitpunkt:** Klickt der Wizard «Nein, zurück» innerhalb der 5 s, wird es
    auch nach der Verarbeitungszeit (1 s bzw. 3 s) noch ausgeführt.
15. **Störungen werden nur von angenommenen Wizard-Eingaben verbraucht**; eine durch Touch verworfene
    Eingabe gibt ihre Störung zurück.
16. **Abnahme «nur Touch/Tastatur»:** Störung bzw. Rückfrage löst der Wizard aus (sie existieren nur
    bei Sprache, B8); *Reaktion und Korrektur* der Testperson erfolgen ausschliesslich per Touch bzw.
    Tastatur. T1 Touch: Fehler scharf, Wizard «weiter» → Quittung «wiederholen», Korrektur per Touch.
17. **REPEAT in `paused`** liest den Schritt vor, die Pause bleibt.
18. **Wiedereinstieg aus `cancelled`** immer in Selbststeuerung (Führungsmodus wird nicht
    wiederhergestellt).
19. **Führ mich / Selbst steuern in `paused`** werden abgelehnt: «Zuerst fortsetzen».
20. **RESET** setzt auch alle Störungen zurück.
21. **Touch/Tastatur senden nie UNKNOWN** (es gibt keinen Button dafür); YES/NO/UNDO/QUANTITY sind
    über Dialog-, Rückgängig- und Zutaten-Buttons möglich.
23. **GOTO auf den aktuellen Schritt in Selbststeuerung** ändert nichts (Rückgängig-Fenster bleibt
    offen); im Führungsmodus beginnt der Schritt neu mit reading (Code-Review Reducer).
24. **«So kannst du fragen» im Führungsmodus (reading/working) mit offenem Rückgängig-Fenster**
    beginnt mit ‹nein, zurück›, wie in der Selbststeuerung (Code-Review Reducer).
22. **Zutaten-Einträge sind Buttons** (QUANTITY per Touch/Tastatur) – sonst wäre T2 ohne Sprache nicht
    erfüllbar.

---

## 4. Nachrichtenformat (WebSocket `/ws`, JSON)

### Client → Server

```ts
// Eingabe (Tablet: touch/keyboard; Wizard: wizard-voice)
{ type: 'input', intent: Intent, arg?: string | number, source: 'wizard-voice' | 'touch' | 'keyboard' }

// Steuerung (nur Wizard)
{ type: 'control', action: 'reset' }
{ type: 'control', action: 'participant', value: 'P0'…'P5' }
{ type: 'control', action: 'task', value: 'T1'…'T6' | '' }   // '' = Aufgabe beenden
{ type: 'control', action: 'inject' }                          // falsch erkannt scharf/aus
{ type: 'control', action: 'noise' }                           // Lärm-Modus 2 Eingaben / aus
{ type: 'control', action: 'slow' }                            // nächste Eingabe 3 s / aus
{ type: 'control', action: 'note', value: string }             // Freitext, max. 500 Zeichen
{ type: 'control', action: 'recipe', value: string }           // Rezept-ID aus dem Katalog → Übersicht (v3)
```

Rezept-Import (v3, nur Wizard) über HTTP, weil Seitenquelltexte grösser als 4 KB sind:
`POST /api/recipes` mit `Content-Type: application/json` (sonst 415) und Body `{ url }` oder
`{ text }`, höchstens 4 MB. Antwort `200 { id, title, steps, ingredients }` oder `400 { error }`.
- `text`: eigenes Rezept-JSON, schema.org/Recipe als JSON-LD oder HTML-Quelltext (die
  `<script type="application/ld+json">`-Blöcke werden gelesen).
- `url`: nur http(s), ohne Zugangsdaten, höchstens 3 Weiterleitungen, 8 s, 3 MB. Geprüft wird die
  IP-Adresse beim Verbindungsaufbau (lookup-Hook), nicht vorher. So hilft weder DNS-Rebinding noch
  eine Weiterleitung auf eine interne Adresse. Gesperrt: private, Loopback-, Link-Local- und
  Multicast-Netze (IPv4/IPv6, auch IPv4-in-IPv6).
- Jedes Ergebnis geht durch `validateRecipe`: Grenzen 60 Schritte, 80 Zutaten, Textlängen, Mengen > 0,
  Zutat-IDs `[a-z0-9-]`. Gespeichert wird `recipes/<slug>.json`, der Name ist bereinigt und die Datei
  wird nie überschrieben (`-2`, `-3` …). Das Standardrezept ist nicht ersetzbar.

Der Server prüft jede Nachricht und verwirft alles andere:
- Intent aus der bekannten Liste, Quelle aus der Liste; UNKNOWN nur mit `wizard-voice` (#21).
- `arg`: GOTO nur ganze Zahl 1…N (N des aktuellen Rezepts), QUANTITY nur Zutat-ID des aktuellen Rezepts,
  SELECT_RECIPE ganze Zahl 1…Katalog oder bekannte Rezept-ID, TIMER ganze Zahl 1…180 oder ohne, sonst kein `arg`.
- Steuerung: Teilnehmer `^P[0-5]$`, Aufgabe `^T[1-6]$` oder leer, Notiz String ≤ 500 Zeichen.
- `ws` mit `maxPayload` 4 KB.
- CSV: Zellen, die mit `= + - @` beginnen, bekommen ein führendes `'` (Formel-Injection in Excel).
- **Annahme:** «Steuerung nur vom Wizard» wird nicht technisch erzwungen (kein Login, Auftrag);
  wer im selben Netz die Wizard-URL kennt, kann steuern. Für eine Testsitzung im eigenen Hotspot
  akzeptabel, im README dokumentiert.

`source: 'wizard-voice'` → `HEAR`, sonst `INPUT`.

### Server → alle Clients (nach jeder Änderung)

```ts
{ type: 'state', state: State, meta: { participant, task, injectArmed, noiseLeft, slowNext }, catalog: { id, title }[], now: number, logCount: number }
```

`now` = Server-Uhr; Clients berechnen daraus den Uhren-Versatz (Countdown, Ablauf von Quittungen).

### Server-Timer
Genau zwei Timer, beide aus dem Zustand abgeleitet und nach jedem Ereignis neu gesetzt:
`pending.until` → `PROCESS`, `nextTick(state)` = das Frühere aus `mode.until` (nur guided) und
allen `timers[].until` → `TICK`.

Umbenennung (v3): Der Sprachbefehl für GUIDE_ON heisst «Automatisch» (Button, Hinweise, Ausgabe),
weil «führ mich» oft als «für mich» erkannt wurde. Die Erkennung akzeptiert weiterhin «führ mich» und
«für mich» als ganze Äusserung.

---

## 5. Logging

Ein Eintrag pro Ereignis, im Speicher + `logs/<ID>_<Startzeit>.json` pro Sitzung; CSV-Export
`/api/log.csv` (UTF-8 mit BOM).

| Feld | Inhalt |
|---|---|
| time | ISO-Zeitstempel |
| participant, task | P0–P5, T1–T6 oder leer |
| event | `heard` (Wizard-Klick), `executed`, `input` (Touch/Tastatur), `dropped`, `discarded`, `tick`, `control`, `note` |
| source | `wizard-voice` / `touch` / `keyboard`; `system` (TICK), `wizard` (Steuerung) |
| requested | was ausgelöst wurde (z. B. NEXT) |
| intent | was angewendet wird (z. B. REPEAT bei Fehler, UNKNOWN bei Lärm) |
| arg | Schritt/Zutat |
| before, after | `describe(mode)` vorher/nachher |
| injected, noiseMode | true/false |
| delayMs | Verarbeitungszeit (1000/3000) bei `heard`/`executed`, sonst 0 |
| note | Freitext-Notiz des Wizards |
| transcript | nur Mikrofon: erkannter Wortlaut |
| recipe | ID des Rezepts nach dem Ereignis (v3; letzte Spalte, damit bestehende Auswertungen weiter passen) |

---

## 6. Testplan – wie jedes Abnahmekriterium geprüft wird

### 6.1 Automatisiert (läuft bei `npm test`)
- **Reducer** (`machine.test.ts`): jede Zeile von 3.4 mindestens für die relevanten Spalten,
  alle Grenzfälle aus 3.4, TICK-Tabelle 3.5, Feedback-Arten 3.3, `hints()` 3.6.
- **Server** (`server.test.ts`): startet `node server/index.ts` auf freiem Port, steuert per
  WebSocket: Verzögerung 1 s / 3 s (langsam), `dropped`, `discarded`, Erkennungsfehler, Lärm nur auf
  Wizard, Log-Felder und Quellen, CSV-Kopfzeile, Notiz.

### 6.2 Automatisiert vom Hauptagenten (headless Chrome per DevTools-Protokoll, nicht im Repo)
Für jede Aufgabe T1–T6 drei Durchläufe: **Wizard-Sprache**, **nur Touch** (Mausklicks auf dem
Tablet), **nur Tastatur** (Tasten + Tab/Enter auf dem Tablet). Geprüft werden sichtbare Texte und
die Log-Einträge (`source`).

In den Spalten «nur Touch» und «nur Tastatur» löst der Wizard nur die Störung bzw. Rückfrage aus
(#16); jede Reaktion der Testperson kommt per Touch bzw. Tastatur und wird im Log mit dieser
Quelle geprüft.

| Aufgabe | Wizard-Sprache | nur Touch | nur Tastatur |
|---|---|---|---|
| T1 | Start, Erkennungsfehler scharf, «weiter» → «Verstanden: ‹wiederholen›», Korrektur mit «weiter» bis Schritt 4; zweiter Lauf: Korrektur per «Nein, zurück» nach falschem Schrittwechsel | Fehler scharf, Wizard «weiter» → Quittung sichtbar; Korrektur und Weg zu Schritt 4 per Touch (Weiter; Rückgängig-Button nach Wizard-Schrittwechsel) | wie Touch, mit → und U |
| T2 | Zutaten-Buttons Kokosmilch, Currypaste → Untertitel + Einblendung; «mehrdeutig» in Übersicht und bei Schritt 6 → clarify → Auswahl | Zutaten → Kokosmilch, Currypaste (gesprochen, eingeblendet, Log `touch`); Wizard «mehrdeutig» → Option antippen | Z, Tab/Enter auf Kokosmilch/Currypaste; clarify per Tab/Enter, Esc = Nein |
| T3 | Lärm-Modus, 2 Eingaben → Hinweis + Hervorhebung | Lärm-Modus, 2 Wizard-Eingaben → Hinweis, dann Weiter per Touch | dito, dann → |
| T4 | Pause, Fortsetzen → gleicher Schritt (self und guided mit Restzeit) | Pause/Fortsetzen-Button | Leertaste ×2 |
| T5 | Führ mich, warten bis proposing, «ja», «selbst steuern»; Modus-Anzeige über dem Schritttext in jedem Zwischenschritt geprüft | Führ mich, «Ja, weiter», Selbst steuern | F, J, F |
| T6 | Beenden → «nein» → unverändert; Beenden → «ja» → cancelled | Beenden, Nein, Beenden, Ja | Esc, N, Esc, J |

Die Durchläufe liegen als `scripts/e2e.mjs` im Repo (nur `ws` + lokales Chrome, keine neue
Abhängigkeit), damit das Team sie wiederholen kann. Server-Unit-Fälle zusätzlich: #12–#15, #20, #21,
Validierung, CSV-Entschärfung.

Zusätzlich: `npm run build` ohne Fehler; Log am Ende auf vollständige Quellen geprüft; Screenshots
der vier Mockup-Zustände; Fokus-Reihenfolge und Fokus im Dialog.

### 6.3 Nur das Team (Checkliste am Ende)
Echtes Tablet (iPad/Android) im Hotspot, Lesbarkeit aus 1 m, Klang der Sprachausgabe, Lautstärke
des Lärms, Reaktionsgefühl der 1-s-Verzögerung, VoiceOver/TalkBack, PWA-Installation, Wake Lock auf
dem Gerät.

---

## 7. Bau-Reihenfolge und Reviews

| # | Teil | Ablauf | Modell Subagent |
|---|---|---|---|
| 1 | Plan | dieser Plan → Prüfung | Opus (Prüfung) |
| 2 | Reducer + Tests | umsetzen → Review gegen 3.4–3.6 → Commit | Sonnet (Review) |
| 3 | Tablet-UI | `TabletView` + `/mockup` → Screenshots → **OK des Teams** → Container anbinden → Commit | – |
| 4 | Server-Sync + Logging | pending-Timer, Störungen, Log-Felder (Abschnitt 5), CSV → `server.test.ts` → Review (Sync und Logging) → Commit | Sonnet (Review) |
| 5 | Wizard | Buttons, Notiz, Störungen, Spiegelung mit `hints()` → Review → Commit | Sonnet (Review) |
| 6 | README, CLAUDE.md, PWA-Kontrolle | einfach umsetzen → Commit | Haiku (README-Abgleich Tastenkürzel/Tabellen) |
| 7 | E2E 6.2 | alle 18 Durchläufe, Bericht mit Annahmen und Checkliste | – |

Abbruchregel: Ein Fehler, der drei ernsthafte Versuche überlebt, wird mit Zusammenfassung an einen
neuen Subagenten (Opus) übergeben.

### README-Pflichtinhalte (Auftrag 6)
Installation/Start mit einem Befehl · Laptop-IP finden, Tablet verbinden (Hotspot) · Fehlerbehebung
Firewall/WLAN · PWA installieren iPad/Android · Ablauf Testsitzung aus Wizard-Sicht (inkl. Notiz,
langsam, Lärm, Küchenlärm `public/noise.mp3` mit Abspielen/Stopp/Lautstärke) · Tastenkürzel Tablet und
Wizard · Mermaid-Zustandsdiagramm inkl. `clarify` und `processing` · Simulationsgrenzen-Tabelle ·
Satz «Die Störungen testen die Interaktion; sie sagen nichts über echte Fehlerraten aus.» ·
Annahme «Steuerung nicht technisch geschützt».
