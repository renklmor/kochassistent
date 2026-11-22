# Kochassistent – Medium-Fidelity-Prototyp (ZHAW NUI, Design Lab 3)

Sprachbasierte, berührungsfreie Rezeptbedienung. Die Spracherkennung spielt ein Teammitglied
(Wizard-of-Oz). Tablet und Wizard sind über einen kleinen Node-Server auf dem Laptop live
synchronisiert. Kein Login, keine Datenbank, keine Cloud.

| Ansicht | Gerät | URL |
|---|---|---|
| `/tablet` | iPad quer (Testperson) | `https://<laptop-ip>:5173/tablet` |
| `/wizard` | Laptop (für die Testperson nicht sichtbar) | `https://localhost:5173/wizard` |

---

## 1. Installation und Start

Voraussetzung: Node.js ≥ 22.18 (der Server läuft direkt als TypeScript, ohne Build-Schritt).

```bash
npm install && npm start     # Testbetrieb: baut die App und startet den Server
npm run dev                  # Entwicklung mit Hot-Reload (ohne Service Worker)
npm test                     # Reducer- und Schlüsselwort-Tests (Vitest)
npm run build                # Typprüfung + Build
```

Beim Start gibt der Server die fertigen Adressen aus, inklusive Laptop-IP:

```
Kochassistent läuft (Testbetrieb, HTTPS)
  Wizard (Laptop):  https://localhost:5173/wizard
  Tablet:           https://192.168.1.101:5173/tablet
```

Laptop-IP von Hand finden: macOS `ipconfig getifaddr en0`, Windows `ipconfig` (IPv4-Adresse).
Anderer Port: `PORT=8080 npm start`.

### HTTPS einrichten (einmalig, nötig fürs iPad)

Ohne HTTPS funktioniert der Test, aber auf dem iPad fallen **Service Worker (PWA-Cache),
Wake Lock und Web Speech** weg. Der Server nutzt automatisch HTTPS, sobald `certs/cert.pem`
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

### Rezept ersetzen

Alles Inhaltliche steht in `src/data/recipe.json` (aktuell ein **Beispiel**, bitte durch das
Rezept aus dem Dialogskript ersetzen). Jeder Schritt hat `text`, `durationSec` und
`ingredients` (IDs aus der Zutatenliste). `npm test` prüft, dass Kokosmilch und Currypaste
vorhanden sind und es mindestens 7 Schritte gibt.

### Zeiten anpassen

`src/config.ts`: Quittung (3 s), Rückgängig-Fenster (5 s), Touch-Hinweis (6 s), Wartezeit nach
«Noch nicht» (20 s), Verkürzungsfaktor der Schrittdauer (`TIME_FACTOR = 0.1`, also läuft ein
10-Minuten-Schritt im Test 60 s), geschätzte Vorlesedauer pro Zeichen.

---

## 2. Ablauf einer Testsitzung (Wizard)

1. **Vorher:** `npm start`. Auf dem iPad die Tablet-URL öffnen (oder die installierte App) und
   **«Tippe hier, um zu beginnen»** antippen, *bevor* die Testperson übernimmt. Das schaltet Ton
   und «Bildschirm bleibt an» frei.
2. **Reset:** Im Wizard «⟲ Reset auf Rezeptanfang» und innert 3 s nochmals klicken.
3. **Teilnehmer-ID** wählen (P0–P5). Damit beginnt eine neue Log-Datei `logs/P3_<Zeit>.json`.
4. **Aufgabe markieren:** «▶ T1 starten». Ein Klick auf eine andere Aufgabe beendet die laufende
   automatisch, «■ T1 beenden» beendet sie ausdrücklich.
5. **Äusserungen umsetzen:** Was die Testperson sagt, per Button oder Taste auslösen. Die Spiegelung
   links zeigt den Tablet-Zustand und **«Sinnvoll jetzt»**. Buttons ohne Wirkung im aktuellen
   Zustand sind abgeschwächt (aber klickbar). Bei Unverständlichem: **X / «Nicht verstanden»**.
   Optional **H**, sobald die Person zu sprechen beginnt: Das Tablet zeigt «verarbeitet …» bis zur
   nächsten Eingabe.
6. **Störungen:**
   - *Erkennungsfehler einspielen*: Das nächste «weiter» per Sprache wird zu «wiederholen».
     Das Tablet quittiert «Verstanden: «wiederholen»», im Log steht `injected: true`.
   - *Lärm-Modus*: Die nächsten 2 **Spracheingaben** werden zu «nicht verstanden». Touch und
     Tastatur bleiben unbeeinflusst, damit T3 lösbar ist.
   - *Küchenlärm*: spielt `public/noise.mp3` auf dem Laptop (Datei selbst ablegen).
7. **Export:** «⬇ Log als CSV» lädt alle Ereignisse seit Serverstart (Excel-tauglich, UTF-8).
   Zusätzlich liegt jede Sitzung als JSON in `logs/`.

Testaufgaben im Überblick: T1 Schritt 1→4 mit eingespieltem Fehler und Korrektur · T2 Mengen
Kokosmilch/Currypaste · T3 Lärm-Modus → Touch-Hinweis → Touch-Weiter · T4 Pause und Fortsetzen
· T5 Führ mich → bestätigen → Selbst steuern · T6 Beenden mit Nein/Ja.

### Log-Format

Pro Ereignis: `time`, `participant`, `task`, `source` (`wizard-voice` / `auto-voice` / `touch` /
`keyboard`, zusätzlich `system` für Zeitübergänge im Führungsmodus und `wizard` für
Sitzungssteuerung), `requested` (was ausgelöst wurde), `intent` (was angewendet wurde, z. B.
`UNKNOWN` im Lärm-Modus), `arg`, `before`, `after`, `injected`, `noiseMode`.
Keine Audioaufnahmen, keine Namen. Enter auf einem fokussierten Button zählt als `keyboard`,
nicht als `touch`.

---

## 3. Simulationsgrenzen

| Bereich | Status | Bemerkung |
|---|---|---|
| Spracherkennung | **simuliert** | Wizard löst Intents aus. Optionaler Auto-Modus: echte Erkennung (Web Speech API, `de-DE`, einfache Schlüsselwörter). Eingaben während der eigenen Sprachausgabe (und 1 s danach) werden ignoriert. Auf dem iPad nicht getestet. |
| Erkennungsfehler, Lärm | **simuliert** | auf Knopfdruck im Wizard |
| Mikrofon-Zustand «verarbeitet» | **simuliert** | Wizard-Taste H; «hört zu / spricht / pausiert» sind echt abgeleitet |
| Sprachausgabe | **umgesetzt** | Browser-TTS (`speechSynthesis`), Stimme de-CH → de-DE. Jede Ausgabe steht auch als Untertitel da. |
| Touch, Tastatur | **umgesetzt** | gleichwertig zur Sprache |
| Zustandsmaschine (Navigation, Mengen, Pause, Führungsmodus, Beenden, Rückgängig) | **umgesetzt** | reiner Reducer mit Unit-Tests |
| Vorlesedauer im Führungsmodus | **vereinfacht** | geschätzt (Zeichen × 65 ms), nicht an das tatsächliche Ende der TTS gekoppelt |
| Schrittdauer | **verkürzt** | `TIME_FACTOR` in `src/config.ts` |
| PWA / Offline | **umgesetzt (nur HTTPS)** | App-Hülle wird gecacht, ohne Laptop-Server ist die App aber nicht bedienbar |
| Bildschirm bleibt an | **umgesetzt, falls verfügbar** | Screen Wake Lock API; Status in der Statusleiste |
| Weckwort («Hey …») | nicht umgesetzt | |
| Dialekterkennung (Schweizerdeutsch) | nicht umgesetzt | |
| Timer-Funktionen («Stell einen Timer») | nicht umgesetzt | Der Countdown im Führungsmodus ist kein Küchentimer |
| Mehrere Rezepte, Portionen umrechnen | nicht umgesetzt | |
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
| F | Führ mich / Selbst steuern |
| Z | Zutatenliste ein/aus |
| U | Rückgängig (5 s nach Schrittwechsel per Sprache) |
| J / N | Ja / Nein (Beenden-Rückfrage, «Bereit für Schritt X?») |
| Esc | Beenden (in der Rückfrage: Nein) |
| S | Start / Wiedereinstieg |
| Tab, Enter | Buttons der Reihe nach fokussieren und auslösen (die Leertaste ist immer Pause/Fortsetzen) |

Die Kürzel stehen auch unten auf dem Tablet-Bildschirm und auf jedem Button.

### Wizard (Laptop)

| Taste | Intent | Taste | Intent |
|---|---|---|---|
| → | Weiter | ← | Zurück |
| R | Wiederholen | T | Start |
| P | Pause | F | Fortsetzen |
| G | Führ mich | S | Selbst steuern |
| N | Noch nicht | C | Beenden |
| J | Ja | K | Nein |
| U | Nein, zurück (Rückgängig) | X | **Nicht verstanden** |
| 1–9 | Geh zu Schritt n | H | Tablet zeigt «verarbeitet» |

Mengenabfragen über die Zutaten-Buttons. Kürzel sind inaktiv, solange ein Auswahlfeld fokussiert ist.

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
```

Lesehilfe: `self` = self(n), `guided` = guided(n, phase), `paused` / `confirmCancel` merken sich
den vorherigen Zustand (`resumeTo`) und kehren mit RESUME bzw. NO genau dorthin zurück,
`cancelled` merkt sich den letzten Schritt.

Regeln, die im Diagramm nicht stehen:
- **UNKNOWN ändert den Zustand nie.** Nach 2 in Folge erscheint «Ich verstehe dich gerade schlecht.
  Du kannst auch auf die Tasten tippen.», und die Touch-Leiste wird hervorgehoben. Jeder erkannte
  Intent setzt den Zähler zurück.
- Erkannte Befehle, die im Zustand nichts bewirken (z. B. BACK bei Schritt 1, GUIDE_ON im
  Führungsmodus), lassen den Zustand ebenfalls unverändert und werden mit einer Erklärung quittiert.
- Nach einem **Schrittwechsel per Sprache** ist 5 s lang «Rückgängig» bzw. «Nein, zurück» möglich.
- Pause und Beenden-Rückfrage frieren die Uhr des Führungsmodus ein. Danach läuft sie mit der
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
src/logic/machine.ts       Zustandsmaschine (reiner Reducer) – von Tablet, Wizard und Server genutzt
src/logic/machine.test.ts  Tests: jede Intent-Zeile, jede Regel, jeder Grenzfall
src/logic/keywords.ts      Schlüsselwort → Intent (Auto-Modus) + Tests
src/config.ts              alle Zeiten
src/data/recipe.json       Rezept (Beispiel)
src/sync.ts                WebSocket-Verbindung zum Server
src/speech/                SpeechInput (WizardInput, WebSpeechInput), SpeechOutput (BrowserTTS)
src/tablet/Tablet.tsx      Tablet-Ansicht
src/wizard/Wizard.tsx      Wizard-Steuerpult
server/index.ts            HTTP(S) + WebSocket, Zustand, Störungen, Führungsmodus-Uhr, Log
public/                    Manifest, Service Worker, Icons (noise.mp3 selbst ablegen)
```
