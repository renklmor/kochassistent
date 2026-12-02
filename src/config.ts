// Zeiten für den Prototyp. Nach dem Pilottest hier anpassen.
export const PROCESS_MS = 1000;        // Verarbeitungszeit jeder Wizard-Eingabe (ab Klick)
export const SLOW_PROCESS_MS = 3000;   // Störung «Langsame Antwort»: nächste Wizard-Eingabe
export const ACK_MS = 3000;            // Quittung «Verstanden: …» sichtbar
export const UNDO_MS = 5000;           // Rückgängig-Fenster nach Schrittwechsel per Sprache
export const HINT_MS = 6000;           // Touch-Hinweis nach 2× «Nicht verstanden» sichtbar
export const GUIDE_WAIT_MS = 20000;    // Führungsmodus: nach «Noch nicht» erneut fragen
export const TIME_FACTOR = 0.1;        // Verkürzung der Schrittdauer im Test (1 = echte Dauer)
export const READ_MS_PER_CHAR = 65;    // geschätzte Vorlesedauer pro Zeichen (Phase «reading»)
export const NOISE_INPUTS = 2;         // Lärm-Modus: so viele Wizard-Eingaben werden zu UNKNOWN
export const MIC_PROCESS_MS = 300;     // echtes Mikrofon: kurze Verarbeitung (die Erkennung selbst dauert schon)
export const TIMER_MAX_MIN = 180;      // längster Küchentimer per Sprache («Timer 10 Minuten»)
export const ALARM_MS = 15000;          // Timer-Alarm sichtbar (länger als Quittungen: man steht evtl. nicht am Tablet)
export const TIMER_MAX_COUNT = 5;      // so viele Küchentimer gleichzeitig
