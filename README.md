# Kochassistent – Medium-Fidelity-Prototyp (ZHAW NUI, Design Lab 3)

Sprachbasierte, berührungsfreie Rezeptbedienung. Die Spracherkennung spielt ein Teammitglied
(Wizard-of-Oz), für Demos kann die App auch selbst über das Mikrofon zuhören (Abschnitt «Demo auf
dem Mac»). Tablet und Wizard sind über einen kleinen Node-Server auf dem Laptop live
synchronisiert. Kein Login, keine Datenbank.

| Ansicht | Gerät | URL |
|---|---|---|
| `/tablet` | iPad quer (Testperson) – oder ein Browserfenster auf dem Mac | `http(s)://<laptop-ip>:5173/tablet` |
| `/wizard` | Laptop (für die Testperson nicht sichtbar) | `http(s)://localhost:5173/wizard` |

Was das Team vor den Tests selbst prüfen muss: **[CHECKLISTE.md](CHECKLISTE.md)**.

---

## Installationshilfe (für alle im Team)

Du brauchst nichts ausser einem Laptop mit Internet. Dauer: ca. 10 Minuten.

**1. Node.js installieren** (einmalig)
- Auf https://nodejs.org die Version **«LTS»** herunterladen und installieren (mindestens 22.18).
- Danach ein **neues** Terminal öffnen (Mac: Programme › Dienstprogramme › Terminal;
  Windows: Startmenü › «PowerShell») und prüfen:
  ```bash
  node -v      # zeigt z. B. v22.19.0 oder v24.x – kleiner als v22.18 geht nicht
  ```

**2. Code holen** – eine der beiden Varianten:
- *Mit Git:* Einladung zum Repository annehmen, dann
  ```bash
  git clone https://github.zhaw.ch/renklmor/kochassistent.git
  cd kochassistent
  ```
  - Mac: Fragt das System nach den «Command Line Tools», auf «Installieren» klicken und danach
    den Befehl wiederholen.
  - Login: Das normale Passwort wird abgelehnt. Am einfachsten **GitHub Desktop**
    (desktop.github.com, mit dem Server `github.zhaw.ch` als «GitHub Enterprise» anmelden,
    dann «Clone repository») – oder im Terminal ein Personal Access Token als Passwort
    (github.zhaw.ch › Settings › Developer settings › Tokens, Recht `repo`).
- *Ohne Git:* Angemeldet auf der Repository-Seite «Code › Download ZIP» (geht nur mit Zugriff,
  weil das Repository privat ist), entpacken, im Terminal in den Ordner wechseln: `cd ` tippen,
  den Ordner ins Terminal ziehen, Enter.

**3. Starten**
```bash
npm install    # einmalig (lädt die Bibliotheken, ca. 1 Minute)
npm start      # baut die App und startet den Server
```
Das Terminal zeigt danach die Adressen an. Das Terminal-Fenster offen lassen, solange ihr testet;
beenden mit **Ctrl + C**.

**4. Öffnen** – in **Google Chrome**:
- Wizard: `http://localhost:5173/wizard`
- Tablet-Ansicht: `http://localhost:5173/tablet` (auf dem Laptop) oder die angezeigte
  `http://<IP>:5173/tablet` (auf dem Tablet im selben WLAN/Hotspot)

**Neue Version holen:** `git pull` (bzw. neues ZIP), dann wieder `npm install` und `npm start`.

| Problem | Lösung |
|---|---|
| `node` oder `npm`: «command not found» / «nicht erkannt» | Node.js nicht installiert, oder das Terminal war schon offen: Terminal schliessen und neu öffnen. |
| Windows PowerShell: «Ausführung von Skripts ist auf diesem System deaktiviert» | Einmalig `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` ausführen und mit «J» bestätigen – oder statt PowerShell die «Eingabeaufforderung» (cmd) verwenden. |
| `npm install` meldet Fehler | Internetverbindung prüfen; im richtigen Ordner? (`ls` bzw. `dir` muss `package.json` zeigen). |
| `EADDRINUSE` / Port belegt | Der Server läuft schon (anderes Terminal). Dort mit Ctrl + C beenden, oder anderen Port: Mac `PORT=8080 npm start`, Windows PowerShell `$env:PORT=8080; npm start`. |
| Mac fragt «Eingehende Verbindungen für node erlauben?» | «Erlauben» – sonst erreicht das Tablet den Laptop nicht. Windows: Firewall-Dialog «Zugriff zulassen» (privates Netzwerk). |
| Seite bleibt leer / «Keine Verbindung zum Laptop» | Läuft `npm start` noch im Terminal? Richtige Adresse (`localhost` nur auf dem Laptop selbst)? |
| Weiteres | Abschnitt «Fehlerbehebung» unten. |

---

## Demo auf dem Mac (mit Mikrofon, ohne Tablet)

Für Vorführungen hört die App selbst zu – echte Spracherkennung des Browsers, kein Wizard nötig.

1. `npm start`, dann in **Chrome** `http://localhost:5173/tablet` öffnen – **genau so, mit
   `localhost`**: Über `http://<IP>:…` blockiert der Browser das Mikrofon (nur `localhost` oder
   HTTPS gelten als sicher).
2. **«🎤 Mit Mikrofon starten»** klicken und den Mikrofon-Zugriff erlauben.
3. Sprechen, z. B. «Start», «weiter», «zurück», «nochmal», «wie viel Kokosmilch?», «wie viel
   davon?», «Schritt vier», «Pause», «fortsetzen», «automatisch», «ja», «noch nicht», «selbst
   steuern», «beenden», «nein, zurück». Oben links steht, was die App gehört hat.
   Ausserdem: «Zutaten» / «was brauche ich?», «schliessen», «Timer» (Dauer des Schritts),
   «Timer 10 Minuten», «wie lange noch?», «Timer 2 stopp», «alle Timer stopp», «andere Rezepte», «Rezept zwei»,
   «Linsensuppe kochen» (Rezeptwahl nur in der Übersicht, am Ende oder nach dem Beenden).
4. Optional in einem zweiten Fenster `http://localhost:5173/wizard` öffnen: Störungen einspielen
   oder eingreifen, wenn die Erkennung danebenliegt. Wizard-Klicks und Mikrofon wirken beide.

Hinweise:
- **Warten, bis die App fertig gesprochen hat.** Während der eigenen Sprachausgabe hört sie
  bewusst nicht zu (sonst versteht sie sich selbst); Dazwischenreden geht deshalb nicht.
- Die Erkennung kennt nur einfache **Schlüsselwörter** (`src/logic/keywords.ts`), kein echtes
  Sprachverständnis. Unbekanntes → «Das habe ich nicht verstanden».
- **Chrome schickt die Audiodaten zur Erkennung an Google**, deshalb braucht es Internet. Für
  Usability-Tests mit Testpersonen den Wizard-Modus («Tippe hier, um zu beginnen») verwenden
  oder die Personen vorher informieren. Safari geht teilweise (Diktierfunktion muss aktiv sein),
  Firefox nicht.
- Mikrofon blockiert? Chrome: Symbol links in der Adresszeile › Mikrofon › Zulassen.
  macOS: Systemeinstellungen › Datenschutz & Sicherheit › Mikrofon › Google Chrome einschalten.
  Windows: Einstellungen › Datenschutz und Sicherheit › Mikrofon › Desktop-Apps Zugriff erlauben.
- **Kein Internet am Vorführort / Erkennung versagt:** Seite neu laden und «Tippe hier, um zu
  beginnen» wählen, dann spielt ein Teammitglied im Wizard-Fenster die Erkennung (Wizard-of-Oz).
- Lange Sätze ohne Befehl (Gespräch im Raum) ignoriert die App; kurze unbekannte Äusserungen
  beantwortet sie mit «nicht verstanden».
- Im Log stehen Mikrofon-Eingaben mit `source = mic-voice` und dem erkannten Wortlaut in
  `transcript`.

---

## 1. Installation und Start (Referenz)

Voraussetzung: Node.js ≥ 22.18 (der Server läuft direkt als TypeScript, ohne Build-Schritt).

```bash
npm install && npm start     # Testbetrieb: baut die App und startet den Server
npm run dev                  # Entwicklung mit Hot-Reload (ohne Service Worker)
npm test                     # Reducer-, Schlüsselwort- und Server-Tests (Vitest)
npm run build                # Typprüfung + Build
npm run e2e -- http://localhost:5173   # T1–T6 × Sprache/Touch/Tastatur im headless Chrome (Server muss laufen)
```

Beim Start gibt der Server die fertigen Adressen aus, inklusive Laptop-IP:

```
Kochassistent läuft (Testbetrieb, HTTPS)
  Wizard (Laptop):  https://localhost:5173/wizard
  Tablet:           https://192.168.1.101:5173/tablet
```

Laptop-IP von Hand finden: macOS `ipconfig getifaddr en0`, Windows `ipconfig` (IPv4-Adresse).
Anderer Port: `PORT=8080 npm start`.

**Empfohlen: Handy-Hotspot.** Laptop und Tablet ins WLAN des Hotspots, dann die vom Server
ausgegebene Tablet-Adresse öffnen (im iPhone-Hotspot meist `172.20.10.x`). Die IP ändert sich mit
jedem Netz – nach einem Wechsel die neue Adresse aus der Server-Ausgabe nehmen.

### HTTPS einrichten (einmalig, nötig fürs iPad)

Ohne HTTPS funktioniert der Test (Standard), aber auf dem iPad fallen **Service Worker
(PWA-Cache) und Wake Lock** weg. Der Server nutzt automatisch HTTPS, sobald `certs/cert.pem`
und `certs/key.pem` existieren.

```bash
brew install mkcert
mkcert -install                                  # lokale Zertifizierungsstelle auf dem Laptop
mkdir -p certs
mkcert -cert-file certs/cert.pem -key-file certs/key.pem \
  $(ipconfig getifaddr en0) "$(scutil --get LocalHostName).local" localhost
```

iPad einmalig vorbereiten:
1. `open "$(mkcert -CAROOT)"` und die Datei **`rootCA.pem`** per AirDrop ans iPad senden
   (**niemals** `rootCA-key.pem` weitergeben).
2. iPad: Einstellungen › «Profil geladen» › Installieren.
3. iPad: Einstellungen › Allgemein › Info › Zertifikatsvertrauenseinstellungen ›
   für «mkcert …» **volles Vertrauen** einschalten.

Bekommt der Laptop eine neue IP-Adresse, muss das Zertifikat neu erstellt werden. Stabiler ist die
`.local`-Adresse, z. B. `https://Mein-MacBook.local:5173/tablet`, die das iPad im selben WLAN
direkt auflöst.

### Fehlerbehebung

| Problem | Lösung |
|---|---|
| Tablet lädt nicht | Gleiches WLAN? macOS-Dialog «Eingehende Verbindungen für node erlauben?» bestätigen bzw. Systemeinstellungen › Netzwerk › Firewall › Optionen › `node` erlauben. |
| Lädt im Hochschul-WLAN (eduroam) nicht | Viele Firmen- und Hochschulnetze trennen Geräte voneinander (Client-Isolation). Lösung: Handy-Hotspot oder eigener Router. |
| «Keine Verbindung zum Laptop» auf dem Tablet | Server läuft? Die App verbindet sich jede Sekunde neu, sobald der Server wieder da ist. |
| Zertifikatswarnung auf dem iPad | Schritt 3 oben (volles Vertrauen) fehlt, oder das Zertifikat passt nicht zur aktuellen IP. |
| Kein Ton auf dem iPad | Zuerst «Tippe hier, um zu beginnen» antippen (iOS gibt Ton erst nach einer Berührung frei). Lautstärke und Stummschalter prüfen. |
| Statusleiste: «Bildschirm: nicht verfügbar» | Ohne HTTPS oder auf älteren iPadOS-Versionen gibt es kein Wake Lock. Dann auf dem iPad Einstellungen › Anzeige & Helligkeit › Automatische Sperre › Nie. |
| Ein Gerät mit anderer Server-Adresse (z. B. später eine App) | `…/tablet?server=192.168.1.101:5173` öffnen, die Adresse wird gespeichert. |

### Rezepte: Standard, weitere, Import

- **Standardrezept** (für T1–T6): `src/data/recipe.json`. Damit startet der Server immer.
- **Weitere Rezepte**: je eine JSON-Datei in `recipes/` (gleiches Format, Dateiname = ID), z. B.
  `recipes/linsensuppe.json`. Der Server lädt den Ordner beim Start; fehlerhafte Dateien werden im
  Terminal gemeldet und übersprungen. `npm test` prüft alle Dateien im Ordner.
- **Import im Wizard** (unten «Rezept importieren»): Link zu einer Rezeptseite einfügen (Seiten mit
  schema.org-Rezept, z. B. Fooby, Swissmilk, Betty Bossi, Chefkoch), oder Seitenquelltext / JSON-LD /
  eigenes JSON einfügen. Blockiert die Seite den Abruf, die Seite im Browser öffnen, Quelltext
  (Chrome: Cmd+Alt+U) kopieren und einfügen. Das Rezept landet als neue Datei in `recipes/` (wird nie
  überschrieben). **Schrittdauer und Zutaten pro Schritt sind geschätzt** – im Tablet prüfen, bei
  Bedarf die Datei anpassen und den Server neu starten. Mit `git add recipes/` fürs Team teilen.
- **Rezept wählen**: Wizard › Testsitzung › «Rezept» (setzt auf die Übersicht zurück), oder auf dem
  Tablet «Andere Rezepte» / sagen «andere Rezepte», «Rezept zwei», «Linsensuppe kochen».
  Für Usability-Tests T1–T6 immer «Rotes Curry» – jede Log-Zeile hat die Spalte `recipe`.

Format (Felder ausser `title`, `ingredients`, `steps` optional):

```json
{ "title": "Linsensuppe", "servings": 4,
  "ingredients": [{ "id": "linsen", "name": "rote Linsen", "amount": 250, "unit": "g" },
                  { "id": "salz", "name": "Salz", "amount": null, "unit": "nach Belieben" }],
  "steps": [{ "text": "Linsen 20 Minuten köcheln.", "durationSec": 1200, "ingredients": ["linsen"] }],
  "clarifyFallback": ["linsen", "salz"] }
```

Das Standardrezept `src/data/recipe.json` ist aktuell ein **Beispiel** (bitte durch das Rezept aus
dem Dialogskript ersetzen). Jeder Schritt hat `text`, `durationSec` und
`ingredients` (IDs aus der Zutatenliste). `clarifyFallback` sind die Zutaten, die «Wie viel
davon?» ausserhalb eines Schritts anbietet. `npm test` prüft, dass Kokosmilch und Currypaste
vorhanden sind und es mindestens 7 Schritte gibt.

### Zeiten anpassen

`src/config.ts`: Verarbeitungszeit einer Wizard-Eingabe (1 s, «langsam» 3 s, Mikrofon 0,3 s), Quittung (3 s), Rückgängig-Fenster (5 s), Touch-Hinweis (6 s), Wartezeit nach
«Noch nicht» (20 s), Verkürzungsfaktor der Schrittdauer (`TIME_FACTOR = 0.1`, also läuft ein
10-Minuten-Schritt im Test 60 s), geschätzte Vorlesedauer pro Zeichen, längster Timer (180 Min.),
Anzeigedauer des Timer-Alarms (15 s).

---

## 2. Ablauf einer Testsitzung (Wizard)

1. **Vorher:** `npm start`. Auf dem iPad die Tablet-URL öffnen (oder die installierte App) und
   **«Tippe hier, um zu beginnen»** antippen, *bevor* die Testperson übernimmt. Das schaltet Ton
   und «Bildschirm bleibt an» frei.
2. **Reset:** Im Wizard «⟲ Reset auf Rezeptanfang» und innert 3 s nochmals klicken.
3. **Teilnehmer-ID** wählen (P0–P5). Damit beginnt eine neue Log-Datei `logs/P3_<Zeit>.json`.
4. **Aufgabe markieren:** «▶ T1 starten». Ein Klick auf eine andere Aufgabe beendet die laufende
   automatisch, «■ T1 beenden» beendet sie ausdrücklich.
5. **Äusserungen umsetzen:** Was die Testperson sagt, per Button oder Taste auslösen. Das Tablet
   zeigt sofort «Gehört: «weiter» – verarbeite …» und führt die Eingabe nach **1 s** aus (simulierte
   Verarbeitung). Weitere Wizard-Klicks in dieser Zeit werden verworfen (Log: `dropped`); tippt die
   Testperson in dieser Zeit, gewinnt der Touch (Log: `discarded`). Die Spiegelung links zeigt den
   Tablet-Zustand, die laufende Verarbeitung und dieselbe Zeile «So kannst du fragen» wie das Tablet.
   Buttons ohne Wirkung im aktuellen Zustand sind abgeschwächt (aber klickbar).
   - Unverständliches: **X / «Nicht verstanden»**.
   - «Wie viel davon?» ohne Zutat: **W** – das Tablet fragt nach, welche Zutat gemeint ist.
   - **Notiz:** Äusserung ohne passende Regel? Unten links eine Notiz erfassen. Sie hängt am
     letzten Log-Eintrag (während «verarbeitet» ist das Feld kurz gesperrt, damit sie am richtigen
     Eintrag landet).
6. **Störungen** (wirken nur auf Spracheingaben – Wizard-Klicks und Mikrofon; Touch und Tastatur bleiben
   unbeeinflusst, damit jede Aufgabe lösbar bleibt):
   - *Erkennungsfehler einspielen*: Das nächste «weiter» wird zu «wiederholen».
     Das Tablet zeigt schon «Gehört: «wiederholen»», im Log steht `injected: true`.
   - *Lärm-Modus*: Die nächsten 2 Eingaben werden zu «nicht verstanden».
   - *Langsame Antwort*: Die nächste Eingabe braucht 3 s statt 1 s.
   - *Küchenlärm*: spielt `public/noise.mp3` auf dem Laptop, mit Abspielen/Stopp und Lautstärke
     (Datei selbst ablegen, z. B. eine lizenzfreie Küchenaufnahme).
   - Eine Störung, deren Eingabe durch Touch verworfen wurde, bleibt scharf. Reset setzt alle zurück.

   **Die Störungen testen die Interaktion; sie sagen nichts über echte Fehlerraten aus.**
7. **Export:** «⬇ Log als CSV» lädt alle Ereignisse seit Serverstart (Excel-tauglich, UTF-8).
   Zusätzlich liegt jede Sitzung als JSON in `logs/`.

Testaufgaben im Überblick: T1 Schritt 1→4 mit eingespieltem Fehler und Korrektur · T2 Mengen
Kokosmilch/Currypaste · T3 Lärm-Modus → Touch-Hinweis → Touch-Weiter · T4 Pause und Fortsetzen
· T5 Automatisch → bestätigen → Selbst steuern · T6 Beenden mit Nein/Ja.

**Annahme:** Die Steuerung ist nicht technisch geschützt (kein Login). Wer im selben Netz die
Wizard-Adresse kennt, kann steuern – deshalb im eigenen Hotspot testen.

### Log-Format

Pro Ereignis: `time`, `participant`, `task`, `event`, `source`, `requested`, `intent`, `arg`,
`before`, `after`, `injected`, `noiseMode`, `delayMs`, `note`, `transcript`, `recipe`.

| Feld | Inhalt |
|---|---|
| `event` | `heard` (Wizard-Klick), `executed` (nach der Verarbeitung), `input` (Touch/Tastatur), `dropped` (Wizard-Klick während Verarbeitung), `discarded` (wartende Wizard-Eingabe durch Touch verworfen), `tick` (Führungsmodus), `control` (Sitzung, Störungen), `note` |
| `source` | `wizard-voice` / `mic-voice` (echtes Mikrofon) / `touch` / `keyboard`, dazu `system` (Führungsmodus-Uhr) und `wizard` (Steuerung) |
| `requested` / `intent` | was ausgelöst wurde / was angewendet wurde (z. B. `NEXT` → `REPEAT` bei Erkennungsfehler, `UNKNOWN` bei Lärm) |
| `before` / `after` | Zustand vorher/nachher, z. B. `self(3)`, `guided(4,proposing)` |
| `delayMs` | Verarbeitungszeit (1000 / 3000) bei `heard` und `executed`, sonst 0 |
| `note` | Freitext-Notiz des Wizards |
| `transcript` | nur Mikrofon: was die Spracherkennung wörtlich verstanden hat |
| `recipe` | ID des Rezepts (z. B. `rotes-curry`); `control` mit `RECIPE` = Wizard hat gewechselt, `IMPORT` = Rezept importiert |

Keine Audioaufnahmen, keine Namen. Enter auf einem fokussierten Button zählt als `keyboard`,
nicht als `touch`.

---

## 3. Simulationsgrenzen

| Bereich | Status | Bemerkung |
|---|---|---|
| Spracherkennung | **simuliert** (Standard) / **echt, einfach** (Mikrofon-Modus) | Im Test löst der Wizard Intents aus. Mikrofon-Modus: Web Speech API (Chrome → Google), nur Schlüsselwörter, `de-CH` (Rückfall `de-DE`), hört während der eigenen Ausgabe nicht zu. |
| Erkennungsfehler, Lärm, langsame Antwort | **simuliert** | auf Knopfdruck im Wizard |
| Verarbeitungszeit, «verarbeitet …» | **simuliert** | feste 1 s (bzw. 3 s) nach jedem Wizard-Klick; «hört zu / spricht / pausiert» sind aus dem Zustand abgeleitet |
| Rückfrage «Welche Zutat?» | **simuliert** | Wizard entscheidet, dass die Äusserung mehrdeutig war (W) |
| Sprachausgabe | **umgesetzt** | Browser-TTS (`speechSynthesis`), Stimme de-CH → de-DE. Jede Ausgabe steht auch als Text da (Untertitel, Quittung oder Schritttext). |
| Touch, Tastatur | **umgesetzt** | gleichwertig zur Sprache |
| Zustandsmaschine (Navigation, Mengen, Rückfrage, Pause, Führungsmodus, Beenden, Rückgängig) | **umgesetzt** | reiner Reducer mit Unit-Tests |
| Vorlesedauer im Führungsmodus | **vereinfacht** | geschätzt (Zeichen × 65 ms), nicht an das tatsächliche Ende der TTS gekoppelt |
| Schrittdauer | **verkürzt** | `TIME_FACTOR` in `src/config.ts` |
| PWA / Offline | **umgesetzt (nur HTTPS)** | App-Hülle wird gecacht, ohne Laptop-Server ist die App aber nicht bedienbar |
| Bildschirm bleibt an | **umgesetzt, falls verfügbar** | Screen Wake Lock API; Status in der Statusleiste |
| Befehl «Automatisch» (Führungsmodus) | **umgesetzt** | ersetzt «führ mich», das die Erkennung oft als «für mich» verstand; «führ mich» und «für mich» (allein) gelten weiterhin |
| Weckwort («Hey …») | nicht umgesetzt | |
| Dialekterkennung (Schweizerdeutsch) | nicht umgesetzt | |
| Küchentimer («Timer 10 Minuten», «Timer» = Schrittdauer) | **umgesetzt** | bis zu 5 Timer gleichzeitig, nummeriert («Timer 2 stopp», «alle Timer stopp»; ohne Nummer nur bei einem Timer), laufen auch in Pause weiter; Alarm gesprochen + 15 s sichtbar. «Timer» ohne Minuten nutzt die Schrittdauer × `TIME_FACTOR` |
| Zutatenliste per Sprache | **umgesetzt** | «Zutaten» öffnet und liest die Zutaten des Schritts vor, «schliessen» schliesst |
| Mehrere Rezepte, Rezeptwahl per Sprache/Touch/Wizard | **umgesetzt** | nur aus Übersicht, Ende, Abbruch (nie mitten im Kochen) |
| Rezept-Import (Link, JSON-LD, Seitenquelltext, eigenes JSON) | **umgesetzt, Schätzung** | Schrittdauer und Zutaten pro Schritt werden aus dem Text geschätzt – nach dem Import prüfen |
| Portionen umrechnen | nicht umgesetzt | bewusst weggelassen (Council: Rechnen, keine Interaktion; ändert alle Mengen) |
| Unterbrechen der Sprachausgabe durch Sprechen (Barge-in) | nicht umgesetzt | eine neue Eingabe (Wizard, Touch, Tastatur) bricht die laufende Ausgabe aber ab |
| Native App (Capacitor) | nicht umgesetzt | siehe Abschnitt 6 |

---

## 4. Tastenkürzel

### Tablet (Testperson)

| Taste | Wirkung |
|---|---|
| → | Weiter (in der Übersicht: Start) |
| ← | Zurück |
| Leertaste | Pause / Fortsetzen |
| R | Wiederholen |
| F | Automatisch / Selbst steuern |
| Z | Zutatenliste ein/aus |
| T | Timer für den Schritt starten / stoppen (weitere Timer: Buttons in der Statusleiste) |
| A | Andere Rezepte (Übersicht, Ende, Abbruch); in der Auswahl 1–9 = Rezept |
| U | Rückgängig (5 s nach Schrittwechsel per Sprache) |
| J / N | Ja / Nein (Beenden-Rückfrage, «Bereit für Schritt X?») |
| Esc | Beenden (in einer Rückfrage: Nein) |
| Tab, Enter | Buttons der Reihe nach fokussieren und auslösen (die Leertaste ist immer Pause/Fortsetzen) |

Jeder Button zeigt seine Taste. Was man sagen kann, steht in der Zeile «So kannst du fragen».

### Wizard (Laptop)

| Taste | Intent | Taste | Intent |
|---|---|---|---|
| → | Weiter | ← | Zurück |
| R | Wiederholen | T | Start |
| P | Pause | F | Fortsetzen |
| G | Automatisch | S | Selbst steuern |
| N | Noch nicht | C | Beenden |
| J | Ja | K | Nein |
| U | Nein, zurück (Rückgängig) | X | **Nicht verstanden** |
| W | Wie viel davon? (Rückfrage) | 1–9 | Geh zu Schritt n (in der Rezeptauswahl: Rezept n) |
| Z | Zutaten | Q | Schliessen |
| M | Timer (Schrittdauer) | O | Timer stopp |
| L | Wie lange noch? | A | Andere Rezepte |

Mengenabfragen über die Zutaten-Buttons, Timer 1/5/10/20 Min. und Rezeptwahl («1: Rotes Curry» …)
über Buttons. Kürzel sind inaktiv, solange ein Eingabefeld fokussiert ist.

---

## 5. Zustandsdiagramm

```mermaid
stateDiagram-v2
    [*] --> start
    start --> self: START / NEXT
    start --> guided: GUIDE_ON

    self --> self: NEXT / BACK / GOTO / REPEAT / QUANTITY
    self --> guided: GUIDE_ON
    guided --> self: GUIDE_OFF

    state guided {
        [*] --> reading
        reading --> working: Vorlesezeit um
        working --> proposing: Schrittdauer um
        proposing --> working: NOT_YET / NO
        proposing --> reading: NEXT / YES
        reading --> reading: NEXT / BACK / GOTO
        working --> reading: NEXT / BACK / GOTO
    }

    self --> paused: PAUSE
    guided --> paused: PAUSE
    paused --> self: RESUME / NEXT
    paused --> guided: RESUME / NEXT

    self --> confirmCancel: CANCEL
    guided --> confirmCancel: CANCEL
    paused --> confirmCancel: CANCEL
    confirmCancel --> self: NO
    confirmCancel --> guided: NO
    confirmCancel --> paused: NO
    confirmCancel --> confirmCancel: alles andere
    confirmCancel --> cancelled: YES

    self --> finished: NEXT am letzten Schritt
    guided --> finished: NEXT / YES am letzten Schritt
    finished --> self: START
    cancelled --> self: START / RESUME

    self --> clarify: QUANTITY_AMBIGUOUS
    guided --> clarify: QUANTITY_AMBIGUOUS
    paused --> clarify: QUANTITY_AMBIGUOUS
    clarify --> self: Zutat / NO / CANCEL
    clarify --> guided: Zutat / NO / CANCEL
    clarify --> paused: Zutat / NO / CANCEL
```

Unabhängig vom Modus gibt es die **Verarbeitung** (`pending`): Jede Wizard-Eingabe wartet 1 s
(bzw. 3 s), bevor sie wie oben angewendet wird. Touch und Tastatur wirken sofort.

```mermaid
stateDiagram-v2
    direction LR
    idle --> processing: Wizard-Klick (heard)
    processing --> idle: nach 1 s / 3 s (executed)
    processing --> processing: weiterer Wizard-Klick (dropped)
    processing --> idle: Touch/Tastatur (discarded, Touch wirkt)
```

Lesehilfe: `self` = self(n), `guided` = guided(n, phase), `paused` / `confirmCancel` / `clarify` merken sich
den vorherigen Zustand (`resumeTo`) und kehren mit RESUME bzw. NO genau dorthin zurück,
`cancelled` merkt sich den letzten Schritt.

Regeln, die im Diagramm nicht stehen:
- **UNKNOWN ändert den Zustand nie.** Nach 2 in Folge erscheint «Ich verstehe dich gerade schlecht.
  Du kannst auch auf die Tasten tippen.», und die Touch-Leiste wird hervorgehoben. Jeder erkannte
  Intent setzt den Zähler zurück.
- Erkannte Befehle, die im Zustand nichts bewirken (z. B. BACK bei Schritt 1, GUIDE_ON im
  Führungsmodus), lassen den Zustand ebenfalls unverändert und werden mit einer Erklärung quittiert.
- Nach einem **Schrittwechsel per Sprache** ist 5 s lang «Rückgängig» bzw. «Nein, zurück» möglich.
- Pause, Rückfragen und Beenden-Rückfrage frieren die Uhr des Führungsmodus ein. Danach läuft sie mit der
  Restzeit weiter. Der Führungsmodus fragt nur und schaltet **nie selbst weiter**.

---

## 6. PWA installieren und spätere App

### iPad
1. HTTPS einrichten (Abschnitt 1), in **Safari** `https://<laptop-ip>:5173/tablet` öffnen.
2. Teilen-Symbol › **Zum Home-Bildschirm**.
3. Die App startet ohne Browserleiste. Grenzen auf iPadOS: `display: "fullscreen"` und die
   Querformat-Vorgabe aus dem Manifest werden ignoriert (Start als `standalone`, die iPad-Statusleiste
   bleibt sichtbar). Das Gerät deshalb von Hand quer halten bzw. die Ausrichtung sperren.

### Android
Chrome › Menü › **App installieren** (nur über HTTPS; das mkcert-Root-Zertifikat unter
Einstellungen › Sicherheit › Verschlüsselung › Zertifikat installieren hinzufügen; **nicht getestet**).

### Spätere Capacitor-App (nicht eingebaut)
Der Prototyp ist so gebaut, dass eine Verpackung möglich bleibt: relative Pfade, keine
`localhost`-Konstanten, Server-Adresse per `?server=` einstellbar, keine Popups/Tabs auf dem
Tablet, Spracheingabe und -ausgabe hinter `SpeechInput` / `SpeechOutput` (`src/speech/`).
Nötige Schritte:
1. `npm i @capacitor/core @capacitor/cli @capacitor/ios @capacitor/android`, `npx cap init`
   mit `webDir: "dist"`, dann `npx cap add ios` / `android`.
2. Server-Adresse fest konfigurieren (der App-Ursprung ist nicht mehr der Laptop): z. B.
   `localStorage`-Wert `server` beim ersten Start setzen oder einen Einstellungsdialog ergänzen;
   `wss://` mit gültigem Zertifikat oder eine ATS-Ausnahme für das lokale Netz.
3. Native Implementierungen einsetzen, ohne die UI zu ändern: `SpeechInput` mit einem
   Speech-Recognition-Plugin, `SpeechOutput` mit einem Text-to-Speech-Plugin, Wake Lock mit
   einem Keep-Awake-Plugin.
4. Berechtigungen: `NSMicrophoneUsageDescription` und `NSSpeechRecognitionUsageDescription` in
   `Info.plist`, `RECORD_AUDIO` in `AndroidManifest.xml`. Querformat in den Projekteinstellungen.
5. Den Service Worker in der App nicht registrieren (Dateien liegen ohnehin lokal).

---

## Projektstruktur

```
docs/plan/                 Auftrag v2 und Systemplan (Übergangstabelle = Spezifikation)
src/main.tsx               Routen /tablet, /wizard (und /mockup nur im Dev-Modus)
src/styles.css             alle Styles (Farben WCAG AA)
src/logic/machine.ts       Zustandsmaschine (reiner Reducer) – von Tablet, Wizard und Server genutzt
src/logic/recipe.ts        Rezept-Typ, Prüfung, Bibliothek, Import (JSON / JSON-LD / Seitenquelltext) + recipe.test.ts
src/logic/keywords.ts      Schlüsselwörter → Intent (Mikrofon-Modus) + keywords.test.ts
src/logic/machine.test.ts  Tests: jede Intent-Zeile, jede Regel, jeder Grenzfall
src/config.ts              alle Zeiten
src/data/recipe.json       Standardrezept (Beispiel, T1–T6)
recipes/                   weitere Rezepte, je eine JSON-Datei (auch Importe)
src/sync.ts                WebSocket-Verbindung zum Server
src/speech/                Schnittstellen (types.ts), SpeechInput (WizardInput, WebSpeechInput), SpeechOutput (BrowserTTS)
src/tablet/Tablet.tsx      Tablet: Sync, Ton, Tasten, Wake Lock
src/tablet/TabletView.tsx  Tablet-Darstellung (rein, Props → JSX)
src/tablet/Mockup.tsx      feste Zustände für /mockup?s=1..6
src/wizard/Wizard.tsx      Wizard-Steuerpult
server/index.ts            HTTP(S) + WebSocket, Zustand, Verarbeitung, Störungen, Uhr, Log
server/recipes.ts          Rezeptordner laden/speichern, Import per Link (mit SSRF-Schutz)
server/server.test.ts      startet den Server im Testbetrieb und prüft ihn per WebSocket
scripts/e2e.mjs            End-to-End T1–T6 × Sprache/Touch/Tastatur (headless Chrome)
public/                    Manifest, Service Worker, Icons (noise.mp3 selbst ablegen)
```
