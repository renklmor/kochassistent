# Auftrag v2 (vom Team, unverändert übernommen) + Antworten auf die Rückfragen

> Quelle: Auftrag des Teams vom 22.11.2026. Die Antworten auf die Rückfragen stehen am Ende.

## 1. Ziel
Am Ende existiert eine Web-App (installierbar als PWA), mit der echte Testpersonen in einer Küche
komplette Aufgaben durchspielen können: Hauptaufgabe, realistischer Fehler mit Recovery, Abbruch
und eine selbst bedienbare Alternative (Touch/Tastatur). Die Spracherkennung wird von einem
Teammitglied simuliert (Wizard-of-Oz). Bewertet wird die Interaktion, nicht die
Erkennungsgenauigkeit. Was echt, simuliert oder nicht umgesetzt ist, muss dokumentiert sein.

## 2. Kontext
Wir sind ein 3er-Team im Modul Natural User Interfaces. Projekt: sprachbasierte, berührungsfreie
Unterstützung beim Kochen mit digitalen Rezepten. Beim Kochen sind die Hände nass, schmutzig oder
beschäftigt. Deshalb wird das Rezept per Sprache bedient, Touch bleibt als Alternative.

Stand MS2 (Wizard-of-Oz mit Tablet-Mockups, 1 Testperson):
- Sprachnavigation (3/3 Schrittwechsel) und Mengenabfragen (2/2) funktionierten.
- Nach einem Missverständnis brauchte die Korrektur 2 Versuche. Problem auf der
  Evaluationsseite: Die Person sah nicht klar, was das System verstanden hatte.
  → Jede Eingabe sichtbar quittieren, Fehlermeldungen mit nächstem Schritt.
- Der optionale Führungsmodus wurde ohne Hinweis nicht gefunden. Problem auf der
  Ausführungsseite: Es fehlte ein Signifier.
  → Sichtbarer Einstieg «Führ mich», aktiver Modus klar gekennzeichnet, Rückkehr über
    «Selbst steuern».

Umgebung: macOS-Laptop (Wizard + Server), Tablet im selben WLAN (iPad oder Android, Chrome/Safari).
Sprache der UI: Deutsch, Schweizer Schreibweise (ss statt ß).

## 3. Was du bauen sollst
Vite + React + TypeScript, zwei Ansichten, live synchronisiert:

1. **/tablet** – Ansicht für die Testperson (Tablet quer)
2. **/wizard** – Steuerpult für den Wizard (Laptop, für die Testperson nicht sichtbar)

Synchronisation über einen kleinen Node-Server (`ws`) auf dem Laptop. Das Tablet verbindet sich
über `http://<laptop-ip>:<port>/tablet`. Der Zustand liegt im Server, beide Ansichten bekommen ihn
gesendet. Kein Login, keine Datenbank, keine Cloud. So wenig Abhängigkeiten wie möglich, kein
UI-Framework ausser React, schlichtes CSS.

### 3.1 Rezeptdaten
`src/data/recipe.json`: Titel «Rotes Curry», Zutaten mit Menge und Einheit (mindestens Kokosmilch
und rote Currypaste), mindestens 7 nummerierte Schritte mit Text, Zutaten-Bezug und geschätzter
Dauer in Sekunden. Fülle die Datei mit plausiblen Beispieldaten und markiere sie oben als
«Beispiel – vom Team durch das Rezept aus dem Dialogskript ersetzen». Nichts hart codieren.

### 3.2 Zustandsmaschine (Kern)
Als reine Reducer-Funktion `(state, event) => state` in einer eigenen Datei, unabhängig von React.
Tablet, Wizard und Logging nutzen sie gemeinsam. Ein Zustandsmodell legt fest: Ereignis +
Bedingung → Reaktion. Wo diese Tabelle nichts sagt, erfinde keine Regel, sondern frag mich.

Zustände:
- `start` – Rezeptübersicht mit Einstiegshinweis («Sag ‹Start› oder tippe auf Start»)
- `processing(input)` – kurze, feste Verarbeitungszeit nach jeder Eingabe (siehe 3.3)
- `self(step)` – Selbststeuerung
- `guided(step, phase)` – Führungsmodus, Phasen `reading` (Schritt wird vorgelesen), `working`
  (Countdown gemäss Schrittdauer, für den Test per Faktor verkürzbar), `proposing` (System fragt
  «Bereit für Schritt X?» und wartet auf Bestätigung)
- `clarify(question, options, resumeTo)` – Rückfrage bei mehrdeutiger Eingabe
- `paused(resumeTo)` – pausiert, merkt sich den genauen vorherigen Zustand
- `confirmCancel(resumeTo)` – Rückfrage «Kochen wirklich beenden?»
- `finished` – letzter Schritt bestätigt, Abschlussmeldung
- `cancelled` – beendet, mit der Möglichkeit, am letzten Schritt wieder einzusteigen

| Intent | Beispiel-Äusserungen | Wirkung |
|---|---|---|
| START | «Start», «Los geht's» | start → self(1) |
| NEXT | «Weiter», «Nächster Schritt» | Schritt +1; in `proposing` = Bestätigung; in `paused` = RESUME |
| BACK | «Zurück», «Vorheriger Schritt» | Schritt −1 (nicht unter 1) |
| REPEAT | «Wiederholen», «Nochmal» | aktuellen Schritt erneut vorlesen, Zustand bleibt |
| GOTO(n) | «Geh zu Schritt 4» | direkt zu Schritt n |
| QUANTITY(zutat) | «Wie viel Kokosmilch?» | Menge sprechen und einblenden, Zustand bleibt |
| QUANTITY_AMBIGUOUS | «Wie viel Milch?», «Wie viel davon?» | → clarify: «Meinst du Kokosmilch oder …?» mit Auswahl-Buttons |
| PAUSE | «Stopp», «Pause» | → paused(resumeTo) |
| RESUME | «Fortsetzen», «Weiter» | paused → resumeTo (exakt derselbe Schritt) |
| GUIDE_ON | «Führ mich» | self(n) → guided(n, reading) |
| GUIDE_OFF | «Selbst steuern» | guided(n, …) → self(n) |
| NOT_YET | «Noch nicht» | proposing → working, erneute Frage nach der Wartezeit |
| UNDO | «Nein, zurück» oder Touch «Rückgängig» | macht den letzten Schrittwechsel rückgängig (nur im Rückgängig-Fenster) |
| CANCEL | «Beenden», «Abbrechen» | → confirmCancel; «Ja» → cancelled, «Nein» → resumeTo |
| UNKNOWN | alles andere | **Zustand ändert sich nie**; Meldung mit nächstem Schritt |

Regeln:
- Unklare Eingaben ändern den Zustand nie.
- **Cancel und Undo sind verschieden:** Cancel/«Nein» verwirft eine offene Rückfrage, ohne etwas zu
  ändern. Undo nimmt eine bereits ausgeführte Änderung zurück.
- Jede erkannte Eingabe wird 3 s sichtbar quittiert, mit Ergebnis: «Verstanden: ‹weiter› →
  Schritt 4». Unterscheide Empfang («Verstanden …»), Fortschritt («verarbeite …») und Ergebnis
  («Schritt 4 von 7»). Zeig ein Ergebnis erst, wenn es eingetreten ist.
- Nach einem Schrittwechsel per Sprache 5 s lang «Rückgängig» anbieten.
- Fehlermeldungen nennen Problem und nächsten Schritt, keine Codes: «Das habe ich nicht verstanden.
  Sag zum Beispiel ‹weiter› oder ‹wiederholen› – oder tippe unten.»
- Nach 2 UNKNOWN in Folge: deutlicher Hinweis «Ich verstehe dich gerade schlecht. Du kannst auch
  auf die Tasten tippen.» Die Touch-Leiste wird kurz hervorgehoben. Zähler zurücksetzen bei jedem
  erkannten Intent.
- Am letzten Schritt führt NEXT nach `finished`.
- Grenzfälle explizit behandeln: BACK bei Schritt 1, GUIDE_ON im Führungsmodus, UNDO ausserhalb
  des Fensters, Eingaben während `confirmCancel`/`clarify` (nur die angebotenen Antworten;
  sonst Rückfrage wiederholen).
- Alle Zeiten (Verarbeitung, Quittung, Rückgängig-Fenster, Führungsmodus-Wartezeit,
  Verkürzungsfaktor) als Konstanten in `src/config.ts`, damit wir sie nach dem Pilottest anpassen.

### 3.3 Simulierte Unsicherheit (Wizard)
Damit die Reaktionszeit nicht davon abhängt, wie schnell der Wizard klickt: Jede Wizard-Eingabe
geht erst in `processing` und wird nach einer festen, konfigurierbaren Verzögerung (Standard
1 s) ausgeführt. Die Verzögerung startet beim Klick des Wizards.

Störungen auf Knopfdruck, im Log markiert:
- **Falsch erkannt (false accept):** Der nächste NEXT wird als REPEAT ausgeführt und so
  quittiert («Verstanden: ‹wiederholen›»). `injected: true`.
- **Nicht erkannt (false reject, «Lärm-Modus»):** Die nächsten 2 Eingaben werden zu UNKNOWN,
  egal was der Wizard drückt. Optional Küchenlärm aus `public/noise.mp3` abspielen
  (Datei legen wir selbst ab; nur Abspielen/Stopp/Lautstärke).
- **Langsame Antwort:** Die nächste Eingabe wird mit 3 s statt 1 s verarbeitet.

Diese Störungen testen die Interaktion. Sie sagen nichts über echte Fehlerraten aus. Das soll so
auch im README stehen.

### 3.4 Tablet-Ansicht (/tablet)
Gestaltungsprinzipien: Signifier (wie fange ich an?), Feedforward (was passiert gleich?),
Feedback (was ist passiert?), Wiedererkennen statt Erinnern.
- Aus ca. 1 m lesbar: «Schritt 4 von 7» + Schritttext gross, darunter die Zutaten dieses
  Schritts mit Mengen.
- **Modus dort, wo die Aufmerksamkeit liegt:** Selbststeuerung, Führungsmodus und Pause
  verändern, was dieselbe Äusserung bewirkt. Zeig den Modus deshalb direkt über dem Schritttext,
  mit Text und Farbe, nicht nur in einer Ecke.
- **Statusleiste:** Mikrofon-Zustand (hört zu / verarbeitet / spricht / pausiert), letzte
  Quittung bzw. Fehlermeldung.
- **«So kannst du fragen»:** Pro Zustand die 3–4 jetzt möglichen Äusserungen klein und dauerhaft
  anzeigen (z. B. in `proposing`: «‹ja› · ‹noch nicht› · ‹selbst steuern›»).
- **Sichtbarer Einstieg «Führ mich»** als eigener, beschrifteter Button mit Sprachhinweis. Im
  Führungsmodus wird daraus «Selbst steuern».
- **Touch-Leiste (vollwertige Alternative für die ganze Aufgabe, inklusive Stoppen und Feedback):**
  Zurück, Wiederholen, Weiter, Pause/Fortsetzen, Zutaten, Führ mich/Selbst steuern, Beenden.
  Ziele mindestens 64 × 64 CSS-px mit Abstand (WCAG 2.2 verlangt minimal 24 px, Apple empfiehlt
  44 pt, Android 48 dp; in der Küche mit nassen Fingern testen wir grösser).
- **Sprachausgabe** über `speechSynthesis` (de-CH, sonst de-DE). Alles Gesprochene steht
  gleichzeitig als Text da.
- Barrierefreiheit (wird in Aufgabe 4 geprüft):
  - komplett per Tastatur bedienbar, logische Fokus-Reihenfolge, sichtbarer Fokusrahmen
  - Tastenkürzel (Pfeil rechts/links, Leertaste = Pause, R = Wiederholen, F = Führ mich,
    Esc = Beenden), auf dem Bildschirm dokumentiert
  - echte `<button>`-Elemente mit sinnvollen Labels, `aria-live="polite"` für Quittungen und
    Status, `aria-live="assertive"` nur für Fehler
  - Kontrast mindestens WCAG AA, keine Information nur über Farbe
  - `prefers-reduced-motion` respektieren
  - kein Zeitlimit ohne Ausweg: Der Führungsmodus schaltet nie selbst weiter

### 3.5 Wizard-Ansicht (/wizard)
Ziel: Reaktion ohne Tippen.
- Grosse Buttons für jeden Intent, Zutaten-Buttons für QUANTITY, ein Button für
  QUANTITY_AMBIGUOUS, Schritt-Buttons 1–n für GOTO, auffälliger Button «Nicht verstanden».
- Tastenkürzel für die häufigsten Intents.
- Spiegelung des Tablet-Zustands und Hinweis, welche Äusserungen in diesem Zustand gelten.
  Kommt eine Äusserung, für die es keine Regel gibt: «Nicht verstanden» drücken und im Log eine
  Notiz erfassen können (Freitext), damit wir die Regel später ergänzen.
- Störungs-Buttons aus 3.3.
- Testsitzung: Teilnehmer-ID (P0–P5), Aufgaben T1–T6 starten/beenden, Reset auf Rezeptanfang.

### 3.6 Logging
Jedes Ereignis mit Zeitstempel: Teilnehmer-ID, Aufgabe, Quelle (`wizard-voice` / `touch` /
`keyboard`), Intent, Zustand vorher/nachher, `injected`, `noiseMode`, `delayMs`, Notiz.
Pro Sitzung als JSON in `logs/`, im Wizard Export als CSV. Keine Audioaufnahmen, keine Namen.

### 3.7 App-Tauglichkeit (PWA)
- Tablet-Ansicht als installierbare PWA: Manifest («Kochassistent», Icons,
  `display: "fullscreen"`, Querformat), Service Worker für die App-Hülle.
- Bildschirm wach halten (Screen Wake Lock API, falls verfügbar; sonst als Grenze dokumentieren).
- Keine hart codierten `localhost`-URLs (Server-Adresse konfigurierbar), relative Pfade.
- Spracheingabe und -ausgabe hinter Schnittstellen kapseln (`SpeechInput` mit `WizardInput`,
  `SpeechOutput` mit `BrowserTTS`), damit später eine echte oder native Erkennung eingesetzt
  werden kann. Capacitor und echte Spracherkennung **nicht** einbauen.

## 4. Nicht im Umfang
Echte Spracherkennung, Weckwort, Dialekterkennung, mehrere Rezepte, Kochtimer, Benutzerkonten,
Gestensteuerung, Capacitor/native App, Einstellungs-Seite für die Testperson.

## 5. Abnahmekriterien
Fertig, wenn alle Testaufgaben vollständig durchspielbar sind – einmal per Wizard-Sprache, einmal
nur per Touch, einmal nur per Tastatur:
- T1: Von Schritt 1 zu Schritt 4. Ein eingespielter Erkennungsfehler wird sichtbar quittiert und
  lässt sich mit einer Eingabe korrigieren (Undo oder Navigation).
- T2: Mengen für Kokosmilch und Currypaste werden gesprochen und angezeigt; «Wie viel Milch?»
  führt zur Rückfrage mit Auswahl.
- T3: Im Lärm-Modus kommt nach 2 nicht verstandenen Eingaben der Touch-Hinweis, der nächste
  Schritt ist per Touch erreichbar.
- T4: Pausieren und am exakt selben Schritt fortsetzen.
- T5: «Führ mich» aktivieren, mindestens einen Schritt bestätigen, «Selbst steuern». Der Modus ist
  jederzeit erkennbar.
- T6: Beenden mit Rückfrage. «Nein» kehrt unverändert zurück, «Ja» beendet.
- Reducer-Tests grün, `npm run build` ohne Fehler, Log vollständig mit korrekter Quelle.

## 6. Dokumentation
- `README.md`: Installation und Start mit einem Befehl, Laptop-IP finden und Tablet verbinden,
  Fehlerbehebung (Firewall/WLAN), PWA installieren (iPad, Android), Ablauf einer Testsitzung aus
  Wizard-Sicht, Tastenkürzel, Zustandsdiagramm als Mermaid.
- **Simulationsgrenzen** als Tabelle: umgesetzt / simuliert / nicht umgesetzt.
- `CLAUDE.md` (kurz, unter 100 Zeilen): Befehle für Start, Test, Build; Konventionen (alle
  Zustandsänderungen nur über den Reducer, Schweizer Schreibweise, Zeiten nur in `config.ts`);
  Stolperfallen, die du beim Bauen findest.

## 7. Arbeitsweise
1. Zuerst Fragen (erledigt, siehe unten).
2. Plan, keine Code-Zeile: `docs/plan/system-plan.md` mit Stack (mit Begründung), Dateistruktur,
   vollständigem Zustandsmodell (Zustand × Intent → Folgezustand), Nachrichtenformat zwischen
   Server, Tablet und Wizard, und wie jedes Abnahmekriterium getestet wird.
3. Unabhängige Plan-Prüfung durch einen neuen Subagenten mit frischem Kontext; Urteil: APPROVE,
   APPROVE AFTER FIXES oder REQUEST CHANGES. Danach auf OK warten.
4. Bauen: Reducer + Tests → Review durch neuen Subagenten gegen das Zustandsmodell; Tablet-UI
   zuerst als statisches Mockup (Selbststeuerung, Führungsmodus-`proposing`, Fehler/Touch-Hinweis,
   Pause) und auf OK warten; Server-Sync, Wizard, Logging: umsetzen + Review; README, CLAUDE.md,
   PWA: einfach umsetzen. Modell pro Subagent explizit wählen. Commit nach jedem geprüften Teil.
5. Keine stillen Annahmen: beim Fertigmelden Annahmen und eigene Entscheidungen auflisten.
6. Nach drei ernsthaften erfolglosen Versuchen stoppen und an neuen Subagenten übergeben.
7. Ehrlich berichten (automatisiert geprüft vs. nicht) und Checkliste für das Team.

---

## Antworten des Teams auf die Rückfragen (22.11.2026): «alles wie empfohlen»

A1. Branch `v2` ab `prototype`; bestehenden v1-Code umbauen (Ablauf aus Abschnitt 7 gilt trotzdem).
A2. Echte Spracherkennung (Auto-Modus, `WebSpeechInput`, `keywords.ts`, Quelle `auto-voice`) komplett entfernen; `SpeechInput` bleibt mit `WizardInput`.
A3. HTTP als Standard, HTTPS automatisch, sobald `certs/` existiert (für iPad: Service Worker, Wake Lock). README dokumentiert die Grenze.
A4. Team testet im Handy-Hotspot. Test auf echtem Gerät macht das Team.
B5. `processing`-Verzögerung nur für Wizard-Eingaben; Touch und Tastatur wirken sofort.
B6. Zweite Wizard-Eingabe während `processing`: ignoriert, als `dropped` geloggt. Touch/Tastatur während `processing`: sofort ausgeführt, wartende Spracheingabe verworfen (geloggt).
B7. `processing` als Feld `pending` neben dem Modus (Modus bleibt sichtbar, Führungsmodus-Uhr läuft weiter); im Plan als Zustand `processing(input)` dokumentiert.
B8. Störungen (falsch erkannt, Lärm, langsam) wirken nur auf Wizard-Eingaben.
C9. Optionen von `clarify`: Zutaten des aktuellen Schritts; in der Übersicht oder bei < 2 Zutaten im Schritt: Kokosmilch, Currypaste + eine dritte Zutat.
C10. In `clarify` gelten: angebotene Zutat → Menge + zurück zu resumeTo; «Nein»/Abbrechen → zurück ohne Änderung; alles andere → Frage wiederholen; UNKNOWN zählt für den Touch-Hinweis.
D. Die v1-Regeln a–n werden beibehalten:
  a YES/NO als Intents (auch Wizard-Buttons) · b YES in proposing = NEXT · c NO in proposing = NOT_YET ·
  d NO bei offenem Rückgängig-Fenster = UNDO · e NEXT in start = START · f GUIDE_ON in start → guided(1, reading) ·
  g NEXT/BACK/GOTO im Führungsmodus bleiben im Führungsmodus (Phase reading) · h Pause und Rückfragen frieren die
  Führungsmodus-Uhr ein · i CANCEL aus paused erlaubt, «Nein» → zurück in die Pause · j cancelled: START/RESUME →
  Wiedereinstieg beim letzten Schritt · k finished: START → neu ab Schritt 1 · l QUANTITY in paused/finished/cancelled
  erlaubt · m PAUSE/BACK/GOTO in start/finished/cancelled abgelehnt mit Erklärung (zählt nicht als UNKNOWN) ·
  n Rückgängig-Fenster nur nach Schrittwechsel per Sprache; jede weitere Zustandsänderung schliesst es.
E11. Beispiele in Fehlermeldungen kommen pro Zustand aus der «So kannst du fragen»-Liste.
E12. Notizfeld unter «Nicht verstanden», hängt die Notiz an den letzten Log-Eintrag; Kürzel inaktiv, solange fokussiert.
E13. Modelle: Plan schreibt der Hauptagent; Plan-Prüfung Opus; Code-Reviews Sonnet; Mechanisches Haiku.
