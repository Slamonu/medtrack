import { useEffect, useState } from 'react';
import { HistoryView } from './views/HistoryView';
import { MedicationsView } from './views/MedicationsView';
import { SettingsView } from './views/SettingsView';
import { TodayView } from './views/TodayView';
import { useAppData } from './store';

const TABS = [
  { id: 'today', label: 'Today', icon: '◷' },
  { id: 'meds', label: 'Medications', icon: '℞' },
  { id: 'history', label: 'History', icon: '☰' },
  { id: 'settings', label: 'Settings', icon: '⚙' },
] as const;
type Tab = (typeof TABS)[number]['id'];

function tabFromHash(): Tab {
  const h = location.hash.replace('#/', '') as Tab;
  return TABS.some((t) => t.id === h) ? h : 'today';
}

export function App() {
  const [tab, setTab] = useState<Tab>(tabFromHash);
  const { ready } = useAppData();

  useEffect(() => {
    const on = () => setTab(tabFromHash());
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);

  return (
    <div className="layout">
      <nav className="nav" aria-label="Main">
        <div className="brand">
          <img src={`${import.meta.env.BASE_URL}icons/icon.svg`} alt="" width={28} height={28} />
          <span>MedTrack</span>
        </div>
        {TABS.map((t) => (
          <a
            key={t.id}
            href={`#/${t.id}`}
            className={tab === t.id ? 'active' : ''}
            aria-current={tab === t.id ? 'page' : undefined}
          >
            <span className="nav-icon" aria-hidden>{t.icon}</span>
            <span>{t.label}</span>
          </a>
        ))}
      </nav>
      <main className="content">
        {!ready ? (
          <p className="muted">Loading…</p>
        ) : tab === 'today' ? (
          <TodayView />
        ) : tab === 'meds' ? (
          <MedicationsView />
        ) : tab === 'history' ? (
          <HistoryView />
        ) : (
          <SettingsView />
        )}
      </main>
    </div>
  );
}
