import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { messages, type Locale } from './i18n';
import './style.css';

type Health = 'checking' | 'ok' | 'unavailable';

function App() {
  const [locale, setLocale] = useState<Locale>('ru');
  const [health, setHealth] = useState<Health>('checking');
  const [attempt, setAttempt] = useState(0);
  const copy = messages[locale];

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  useEffect(() => {
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]);

    async function checkHealth() {
      try {
        const response = await fetch('/api/health', { signal, cache: 'no-store' });
        const payload = response.ok ? await response.json() : null;
        if (!controller.signal.aborted) {
          setHealth(payload?.status === 'ok' ? 'ok' : 'unavailable');
        }
      } catch {
        if (!controller.signal.aborted) setHealth('unavailable');
      }
    }

    void checkHealth();
    return () => controller.abort();
  }, [attempt]);

  return (
    <main>
      <header>
        <h1>NetMap G2</h1>
        <label>
          {copy.language}
          <select
            value={locale}
            onChange={(event) => setLocale(event.target.value === 'en' ? 'en' : 'ru')}
          >
            <option value="ru" lang="ru">Русский</option>
            <option value="en" lang="en">English</option>
          </select>
        </label>
      </header>
      <section aria-labelledby="connection">
        <h2 id="connection">{copy.connection}</h2>
        <p role="status">{copy[health]}</p>
        <button
          type="button"
          disabled={health === 'checking'}
          onClick={() => {
            setHealth('checking');
            setAttempt(attempt + 1);
          }}
        >
          {copy.retry}
        </button>
      </section>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
