# Checkliste fürs Team – Kochassistent (Wizard-of-Oz)

Was automatisch geprüft ist und was ihr selbst prüfen müsst. Details zu allem: `README.md`.

## Stand 23.11.2026

**Erledigt:**
- [x] Prototyp v2: Tablet, Wizard, Server, Logging, PWA, README, Installationshilfe
- [x] Mikrofon-Modus für die Mac-Demo (echte Spracherkennung in Chrome, Wizard als Rückfall)
- [x] Repository auf github.zhaw.ch (`renklmor/kochassistent`), Michael (`biggemic`) hat Schreibzugriff
- [x] Laufen auf Moritz' Mac: `npm start`, Tablet- und Wizard-Ansicht erreichbar

**Automatisch geprüft:**
- [x] 140 Tests grün (`npm test`): Reducer, Schlüsselwörter fürs Mikrofon, Server, Rezeptdaten
- [x] Build fehlerfrei
- [x] Testaufgaben T1–T6 je per Sprache (Wizard), nur Touch und nur Tastatur, im Chrome ohne
      Fenster: 18/18 Durchläufe bestanden (`npm run e2e`)
- [x] Mikrofon-Modus mit simulierter Erkennung: Befehl → Schrittwechsel, App hört sich während
      der eigenen Sprachausgabe nicht selbst
- [x] PWA im Laptop-Chrome installierbar

**Als Nächstes (vor der Demo am Mittwoch):**
1. Alle: Installationshilfe im README durchspielen (Abschnitt 1 unten)
2. Mikrofon-Demo mit echter Stimme im Vorführraum proben (Abschnitt 3b)
3. Rezept aus dem Dialogskript eintragen (Abschnitt 2), sonst zeigt die Demo das Beispiel «Rotes Curry»

**Neu in v3 (Branch `v3-rezepte`):** mehrere Rezepte (`recipes/`), Rezeptwahl per Sprache/Touch/Wizard,
Import per Link oder eingefügtem Text, Küchentimer, Zutatenliste per Sprache. T1–T6 unverändert
(E2E 92/92), Log mit Spalte `recipe`. Zu prüfen: Abschnitt 7 unten.

**Nicht automatisch prüfbar:** alles unten. Erledigtes mit `[x]` abhaken und pushen.

---

## 1. Einmalig einrichten (jedes Teammitglied mit Laptop)

- [ ] Node.js ≥ 22.18 installiert (`node -v`)
- [ ] Repository klonen, dann `npm install`
- [ ] `npm start` startet ohne Fehler und zeigt die Adressen für Wizard und Tablet
- [ ] Wizard auf dem Laptop öffnen: `http://localhost:5173/wizard`
- [ ] Laptop und Tablet im selben Netz (am besten Handy-Hotspot)
- [ ] Tablet öffnet die vom Server ausgegebene Tablet-Adresse
  - Die IP ändert sich mit jedem Netz.
  - Bei Problemen: macOS-Firewall für `node` erlauben (README › Fehlerbehebung).
- [ ] Optional für PWA und «Bildschirm bleibt an» auf dem iPad: HTTPS mit mkcert nach README einrichten
  - **Nie** `rootCA-key.pem` weitergeben.

## 2. Inhalt

- [ ] `src/data/recipe.json` durch das Rezept aus unserem Dialogskript ersetzen
  - Aktuell steht dort ein Beispiel «Rotes Curry».
  - `npm test` prüft danach, ob die Daten zusammenpassen.
- [ ] `public/noise.mp3` ablegen, z. B. eine lizenzfreie Küchenaufnahme
- [ ] Im Wizard «Küchenlärm abspielen» testen

## 3. Auf dem echten Gerät prüfen

- [ ] **iPad bzw. Android-Tablet im Querformat:**
  - Nichts ist abgeschnitten.
  - Die Touch-Leiste ist komplett sichtbar.
  - Die Rückfrage-Dialoge passen auf den Bildschirm.
- [ ] **Touch mit nassen bzw. bemehlten Fingern:** Treffen die Buttons zuverlässig?
- [ ] **Lesbarkeit aus ca. 1 m** (Abstand Arbeitsfläche–Tablet):
  - Schritttext
  - Modus-Anzeige
  - graue Zeile «So kannst du fragen» (18 px, eher klein)
- [ ] **Sprachausgabe:**
  - Vor dem Test «Tippe hier, um zu beginnen» antippen.
  - Klingt die Stimme verständlich (de-CH bzw. de-DE)?
  - Lautstärke im Raum, Stummschalter aus
- [ ] **Küchenlärm:** Lautstärke so einstellen, dass er realistisch stört, aber die Sprachausgabe noch hörbar ist
- [ ] **Antwortgefühl:** Wirken 1 s Verarbeitung und 3 s «langsame Antwort» glaubwürdig?
  - Anpassbar in `src/config.ts`
- [ ] **Bildschirm bleibt an:** Geht das Tablet während eines langen Schritts nicht in den Ruhezustand?
  - Ohne HTTPS: Auto-Sperre am Tablet von Hand ausschalten.

## 3b. Demo auf dem Mac mit Mikrofon (Mittwoch)

- [ ] Jedes Teammitglied: Installationshilfe im README durchgespielt, `npm start` läuft
- [ ] Chrome › `http://localhost:5173/tablet` › «🎤 Mit Mikrofon starten», Mikrofon erlaubt
- [ ] Alle Befehle aus README «Demo auf dem Mac» einmal gesprochen – was wird falsch verstanden?
- [ ] Im Vorführraum testen: Lautsprecher-Lautstärke, Abstand zum Mac, Nebengeräusche, WLAN (Erkennung braucht Internet)
- [ ] Rückfall bereit: zweites Fenster mit `/wizard`, falls die Erkennung danebenliegt
- [ ] Demo-Ablauf (welche Befehle in welcher Reihenfolge) vorher festlegen und einmal proben

## 4. Barrierefreiheit (für Aufgabe 4)

- [ ] **VoiceOver (iPad):**
  - Werden Quittungen angesagt?
  - Landet der Fokus in der Beenden- bzw. Mengen-Rückfrage?
  - Sind alle Buttons verständlich benannt?
- [ ] **TalkBack (Android):** dasselbe
- [ ] **Externe Tastatur am Tablet:**
  - Pfeiltasten, Leertaste, R, F, Z, U, J/N, Esc
  - Tab/Enter
- [ ] Bewegung reduzieren (Systemeinstellung) aktiv: Die Touch-Leiste blinkt nicht mehr.

## 5. Probelauf als Team (vor der ersten Testperson)

- [ ] Eine Person ist Testperson, eine spielt den Wizard. Alle sechs Aufgaben einmal durchspielen:
  - T1: Schritt 1→4 mit eingespieltem Erkennungsfehler und Korrektur
  - T2: Mengen Kokosmilch/Currypaste, dazu einmal «Wie viel davon?» (Wizard-Taste W)
  - T3: Lärm-Modus → Touch-Hinweis → per Touch weiter
  - T4: Pause und Fortsetzen
  - T5: «Automatisch» → «Bereit für Schritt X?» bestätigen → «Selbst steuern»
  - T6: Beenden → Nein, dann Beenden → Ja
- [ ] **Wizard-Reaktion:** Schafft der Wizard es, schnell genug zu klicken?
  - Kürzel stehen unten im Wizard.
  - Bei Unklarem: X «Nicht verstanden» drücken und eine Notiz erfassen.
- [ ] **Log:** Nach dem Probelauf «Log als CSV» herunterladen und in Excel öffnen.
  - Umlaute korrekt?
  - Teilnehmer und Aufgabe in jeder Zeile?
- [ ] Sitzt der Wizard-Laptop so, dass die Testperson ihn nicht sieht?

## 6. Vor jeder Testsitzung

- [ ] `npm start`, Tablet-Adresse öffnen, «Tippe hier, um zu beginnen» antippen
- [ ] Im Wizard «Reset auf Rezeptanfang» (zweimal klicken)
- [ ] Teilnehmer-ID wählen (P0–P5). Damit beginnt eine neue Log-Datei.
- [ ] Je Aufgabe «▶ Tn starten» bzw. «■ beenden» klicken
- [ ] Nach der Sitzung: CSV herunterladen, `logs/`-Ordner sichern
  - Keine Namen, keine Audioaufnahmen
- [ ] Beim Auswerten beachten: **Die Störungen testen die Interaktion; sie sagen nichts über echte Fehlerraten aus.**

## 7. Neu in v3 (Rezepte, Import, Timer)

- [ ] Vor jeder Testsitzung: Wizard › «Rezept» steht auf **Rotes Curry** (T1–T6 sind dafür geschrieben)
- [ ] Mikrofon-Demo: «Zutaten», «schliessen», «Timer», «Timer 5 Minuten», «wie lange noch?», zwei Timer gleichzeitig, «Timer 2 stopp», «alle Timer stopp», «automatisch»,
      «andere Rezepte», «Rezept zwei», «Linsensuppe kochen» – was wird falsch verstanden?
- [ ] Timer-Alarm im Raum hörbar? (Sprachausgabe; das Tablet piept nicht)
- [ ] Ein echtes Rezept per Link importieren (z. B. Fooby/Swissmilk) und im Tablet durchklicken:
  - Stimmen Schritte, Mengen und Einheiten?
  - Geschätzte Schrittdauer und Zutaten pro Schritt bei Bedarf in `recipes/<name>.json` korrigieren, Server neu starten
- [ ] Rezepte fürs Team teilen: `git add recipes/` und pushen
- [ ] VoiceOver: Rezeptauswahl, Timer-Button in der Statusleiste und der Alarm werden angesagt

