// Reine Tablet-Ansicht: Props → JSX. Wird vom Container (Tablet.tsx) und vom Mockup (/mockup) genutzt.
import type { MouseEvent } from 'react';
import { RECIPE, STEP_COUNT, stepOf, ingredient, hints, type Intent, type Mode, type State } from '../logic/machine.ts';
import { ACK_MS, HINT_MS } from '../config.ts';
import type { MicState } from '../speech/types.ts';

export type InputSource = 'touch' | 'keyboard';
export type Act = (intent: Intent, source: InputSource, arg?: string | number) => void;

// Enter auf einem fokussierten Button löst ebenfalls click aus, dann mit detail === 0.
const sourceOf = (e: MouseEvent): InputSource => (e.detail === 0 ? 'keyboard' : 'touch');
const KEY_NAMES: Record<string, string> = { '→': 'ArrowRight', '←': 'ArrowLeft', Leer: 'Space', Esc: 'Escape' };

function Btn(p: { label: string; voice?: string; keyHint?: string; className?: string; onPress: (s: InputSource) => void; autoFocus?: boolean }) {
  return (
    <button type="button" className={p.className} onClick={(e) => p.onPress(sourceOf(e))} autoFocus={p.autoFocus}
      aria-keyshortcuts={p.keyHint && (KEY_NAMES[p.keyHint] ?? p.keyHint)}>
      <span className="btn-label">{p.label}</span>
      {(p.voice || p.keyHint) && (
        <span className="btn-hint">{p.voice}{p.keyHint && <kbd aria-hidden="true">{p.keyHint}</kbd>}</span>
      )}
    </button>
  );
}

// Der Modus unter Pause und Rückfragen (bestimmt, was «Führ mich»/«Selbst steuern» anzeigt)
const underlying = (m: Mode): Mode => ('resumeTo' in m ? underlying(m.resumeTo) : m);

// Modus direkt über dem Schritttext (Text + Farbe + Symbol), inkl. Feedforward: was «weiter» jetzt bewirkt.
function ModeBanner({ mode, now }: { mode: Mode; now: number }) {
  const m = mode.kind === 'paused' ? mode : underlying(mode);
  if (m.kind === 'self') return <p className="mode mode-self"><b>✋ Du steuerst selbst</b> <span>«weiter» zeigt den nächsten Schritt</span></p>;
  if (m.kind === 'paused') return <p className="mode mode-paused"><b>⏸ Pausiert</b> <span>«fortsetzen» macht hier weiter</span></p>;
  if (m.kind !== 'guided') return null;
  const detail = m.phase === 'reading' ? 'ich lese den Schritt vor'
    : m.phase === 'working' && m.until !== null ? `arbeite in Ruhe – ich frage in ${Math.max(0, Math.ceil((m.until - now) / 1000))} s nach`
    : 'ich warte auf deine Bestätigung';
  return <p className="mode mode-guided"><b>▶ Ich führe dich</b> <span>{detail}</span></p>;
}

function IngredientButtons({ ids, act, focusFirst }: { ids: string[]; act: Act; focusFirst?: boolean }) {
  return (
    <ul className="ingredients">
      {ids.map((id, i) => {
        const ing = ingredient(id)!;
        return (
          <li key={id}>
            <button type="button" onClick={(e) => act('QUANTITY', sourceOf(e), id)} autoFocus={focusFirst && i === 0}>
              <span className="btn-label"><strong>{ing.amount} {ing.unit}</strong> {ing.name}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

export type ViewProps = {
  s: State; now: number; connected: boolean; speaking: boolean; wake: string;
  mic?: MicState; heard?: string; // nur mit echtem Mikrofon
  showIngredients: boolean; toggleIngredients: () => void; act: Act;
};

export function TabletView({ s, now, connected, speaking, wake, mic: micState, heard, showIngredients, toggleIngredients, act }: ViewProps) {
  const mode = s.mode;
  const step = stepOf(mode);
  const fb = s.feedback;
  const fbFresh = fb && (fb.kind === 'progress' ? !!s.pending : now - fb.at < (fb.kind === 'hint' ? HINT_MS : ACK_MS));
  const polite = fbFresh && (fb.kind === 'progress' || fb.kind === 'ack' || fb.kind === 'info') ? fb.text : '';
  const assertive = fbFresh && (fb.kind === 'error' || fb.kind === 'hint') ? fb.text : '';
  const highlight = fbFresh && fb.kind === 'hint';
  const guided = underlying(mode).kind === 'guided';
  const paused = mode.kind === 'paused';
  const micProblem = micState && micState !== 'hört zu' && micState !== 'aus' ? `Mikrofon: ${micState}` : '';
  const mic = !connected ? 'keine Verbindung' : micProblem || (s.pending ? 'verarbeitet …' : speaking ? 'spricht' : paused ? 'pausiert' : 'hört zu');
  const undoLeft = s.undo ? Math.ceil((s.undo.until - now) / 1000) : 0;
  const qty = s.quantity && now - s.quantity.at < HINT_MS ? ingredient(s.quantity.id) : undefined;
  const modal = mode.kind === 'confirmCancel' || mode.kind === 'clarify';
  const showStep = step > 0 && mode.kind !== 'finished' && mode.kind !== 'cancelled';
  // Untertitel nur, wenn er etwas sagt, das nicht schon gross dasteht (Schritttext, Quittung)
  const sub = s.say && now - s.say.at < HINT_MS && !(showStep && s.say.text.includes(RECIPE.steps[step - 1].text))
    && s.say.text !== fb?.text ? s.say.text : '';

  return (
    <div className={`tablet ${guided ? 'is-guided' : ''}`}>
      <header className="statusbar">
        <span className={`mic mic-${micProblem ? 'keine' : mic.split(' ')[0]}`}><span aria-hidden="true">🎤</span> {mic}</span>
        {heard && <span className="heard" aria-hidden="true">«{heard}»</span>}
        <span className="feedback" role="status" aria-live="polite">{polite}</span>
        <span className="feedback error" role="alert" aria-live="assertive">{assertive}</span>
        {undoLeft > 0 && !modal && (
          <Btn className="undo" label={`Rückgängig (${undoLeft} s)`} voice="«nein, zurück»" keyHint="U" onPress={(src) => act('UNDO', src)} />
        )}
        {wake !== 'aktiv' && <span className="small wake">Bildschirm: {wake}</span>}
      </header>

      <main className="content" inert={modal}>
        {mode.kind === 'start' && (
          <section>
            <p className="step-no">{STEP_COUNT} Schritte · für {RECIPE.servings} Personen</p>
            <h1 className="step-text">{RECIPE.title}</h1>
            <IngredientButtons ids={RECIPE.ingredients.map((i) => i.id)} act={act} />
            <p className="lead">Sag «Start» oder tippe auf Start.</p>
          </section>
        )}

        {showStep && (
          <section className={paused ? 'dimmed' : ''}>
            <ModeBanner mode={mode} now={now} />
            <p className="step-no">Schritt {step} von {STEP_COUNT}</p>
            <div className="progress" aria-hidden="true">
              {RECIPE.steps.map((_, i) => <span key={i} className={i < step ? 'done' : ''} />)}
            </div>
            <p className="step-text">{RECIPE.steps[step - 1].text}</p>
            {RECIPE.steps[step - 1].ingredients.length > 0 && <IngredientButtons ids={RECIPE.steps[step - 1].ingredients} act={act} />}
          </section>
        )}

        {mode.kind === 'guided' && mode.phase === 'proposing' && (
          <section className="guide-panel" aria-label="Führungsmodus">
            <p className="lead">{step >= STEP_COUNT ? 'Bist du mit dem letzten Schritt fertig?' : `Bereit für Schritt ${step + 1}?`}</p>
            <div className="row">
              <Btn className="primary" label="Ja, weiter" voice="«ja»" keyHint="J" onPress={(src) => act('YES', src)} autoFocus />
              <Btn label="Noch nicht" voice="«noch nicht»" keyHint="N" onPress={(src) => act('NOT_YET', src)} />
            </div>
          </section>
        )}

        {paused && (
          <section className="pause-panel" aria-label="Pausiert">
            <p className="lead">Mach in Ruhe – ich warte hier.</p>
            <Btn className="primary big" label="Fortsetzen" voice="«fortsetzen»" keyHint="Leer" onPress={(src) => act('RESUME', src)} autoFocus />
          </section>
        )}

        {mode.kind === 'finished' && (
          <section>
            <h1>Geschafft! En Guete.</h1>
            <p className="lead">Das {RECIPE.title} ist fertig.</p>
            <Btn label="Rezept neu starten" voice="«start»" onPress={(src) => act('START', src)} />
          </section>
        )}

        {mode.kind === 'cancelled' && (
          <section>
            <h1>Kochen beendet</h1>
            <Btn className="primary big" label={`Bei Schritt ${mode.lastStep} weitermachen`} voice="«start»" onPress={(src) => act('START', src)} autoFocus />
          </section>
        )}

        {qty && <aside className="quantity" aria-label="Menge"><strong>{qty.amount} {qty.unit}</strong> {qty.name}</aside>}

        {showIngredients && (
          <aside className="overlay-card" aria-label="Alle Zutaten">
            <h2>Zutaten – tippe für die Menge</h2>
            <IngredientButtons ids={RECIPE.ingredients.map((i) => i.id)} act={act} focusFirst />
            <button type="button" onClick={toggleIngredients}>Schliessen <kbd>Z</kbd></button>
          </aside>
        )}

        {sub && <p className="subtitle"><span aria-hidden="true">🔊 </span>«{sub}»</p>}
      </main>

      {mode.kind === 'confirmCancel' && (
        <div className="dialog-backdrop">
          <div role="alertdialog" aria-modal="true" aria-labelledby="dlg-title" className="dialog">
            <h2 id="dlg-title">Kochen wirklich beenden?</h2>
            <div className="row">
              <Btn className="danger" label="Ja, beenden" voice="«ja»" keyHint="J" onPress={(src) => act('YES', src)} />
              <Btn className="primary" label="Nein, weiterkochen" voice="«nein»" keyHint="N" onPress={(src) => act('NO', src)} autoFocus />
            </div>
          </div>
        </div>
      )}

      {mode.kind === 'clarify' && (
        <div className="dialog-backdrop">
          <div role="alertdialog" aria-modal="true" aria-labelledby="dlg-title" className="dialog">
            <h2 id="dlg-title">{mode.question}</h2>
            <div className="row">
              {mode.options.map((id, i) => (
                <Btn key={id} className="primary" label={ingredient(id)!.name} onPress={(src) => act('QUANTITY', src, id)} autoFocus={i === 0} />
              ))}
              <Btn label="Nein" voice="«nein»" keyHint="N" onPress={(src) => act('NO', src)} />
            </div>
          </div>
        </div>
      )}

      <footer className="controls">
        <p className="hints" aria-label="So kannst du fragen">
          So kannst du fragen: {hints(s, now).map((h) => `«${h}»`).join('  ·  ')}
        </p>
        {/* Sprachhinweise stehen in der Zeile darüber; die Buttons zeigen nur Label + Taste (Kürzel auf dem Bildschirm dokumentiert) */}
        <nav className={`touchbar ${highlight ? 'highlight' : ''}`} aria-label="Steuerung" inert={modal}>
          <Btn label="‹ Zurück" keyHint="←" onPress={(src) => act('BACK', src)} />
          <Btn label="Wiederholen" keyHint="R" onPress={(src) => act('REPEAT', src)} />
          <Btn className="primary next" label={mode.kind === 'start' ? 'Start' : 'Weiter ›'} keyHint="→" onPress={(src) => act('NEXT', src)} />
          {paused
            ? <Btn label="Fortsetzen" keyHint="Leer" onPress={(src) => act('RESUME', src)} />
            : <Btn label="Pause" keyHint="Leer" onPress={(src) => act('PAUSE', src)} />}
          <Btn label="Zutaten" keyHint="Z" onPress={toggleIngredients} />
          {guided
            ? <Btn className="guide on" label="Selbst steuern" keyHint="F" onPress={(src) => act('GUIDE_OFF', src)} />
            : <Btn className="guide" label="Führ mich" voice="sag «führ mich»" keyHint="F" onPress={(src) => act('GUIDE_ON', src)} />}
          <Btn className="danger" label="Beenden" keyHint="Esc" onPress={(src) => act('CANCEL', src)} />
        </nav>
      </footer>
    </div>
  );
}
