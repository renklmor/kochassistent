import { createRoot } from 'react-dom/client';
import { Tablet } from './tablet/Tablet.tsx';
import { Wizard } from './wizard/Wizard.tsx';
import { Mockup } from './tablet/Mockup.tsx';
import './styles.css';

const page = location.pathname.replace(/\/$/, '');
const root = createRoot(document.getElementById('root')!);

if (page === '/tablet') root.render(<Tablet />);
else if (page === '/wizard') root.render(<Wizard />);
else if (page === '/mockup' && import.meta.env.DEV) root.render(<Mockup />);
else root.render(
  <main className="chooser">
    <h1>Kochassistent</h1>
    <a href="/tablet">Tablet-Ansicht</a>
    <a href="/wizard">Wizard-Steuerpult</a>
  </main>,
);

// Service Worker nur im Build (npm start); braucht HTTPS oder localhost.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch((e) => console.warn('Service Worker nicht registriert:', e));
}
