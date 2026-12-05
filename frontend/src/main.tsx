import { useEffect, useRef, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { AppShell } from './app-shell';
import { messages, type Copy, type Locale, type Theme } from './i18n';
import './style.css';

type View = 'checking' | 'anonymous' | 'password_change_required' | 'authenticated' | 'unavailable';
type Identity = { state: 'anonymous'; login: null } | {
  state: 'password_change_required' | 'authenticated'; login: string; password_min: number; password_max: number;
};
type Failure = 'invalid_credentials' | 'rate_limited' | 'current_password_invalid' | 'current_password_rate_limited' | 'password_policy'
  | 'password_unchanged' | 'no_session' | 'access_denied' | 'invalid_request' | 'required' | 'mismatch';
type Action = 'login' | 'password' | 'logout';
type Route = '/login' | '/password' | '/start';
type PasswordOutcome = 'confirmed' | 'unknown' | null;
const passwordOutcomeKey = 'netmap.passwordChangeUnconfirmed';
const failures: readonly string[] = [
  'invalid_credentials', 'rate_limited', 'current_password_invalid', 'current_password_rate_limited',
  'password_policy', 'password_unchanged', 'no_session', 'access_denied', 'invalid_request',
];

class ApiError extends Error {
  constructor(readonly code: string) { super(code); }
}

async function request(path: string, method: 'GET' | 'POST', payload?: Record<string, string>) {
  const response = await fetch(`/api/auth/${path}`, {
    method,
    cache: 'no-store',
    signal: AbortSignal.timeout(6000),
    headers: method === 'POST' ? { 'Content-Type': 'application/json', 'X-NetMap-CSRF': '1' } : {},
    body: payload && JSON.stringify(payload),
  });
  if (response.status === 204) return null;
  if (response.status >= 500) throw new Error();
  const data = await response.json();
  if (!response.ok) throw new ApiError(data.code);
  return data as Identity;
}

function readPreference(key: string) {
  try { return localStorage.getItem(key); } catch { return null; }
}

function savePreference(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch { /* Preferences still work for this page. */ }
}

function initialPasswordOutcome(): PasswordOutcome {
  try { return sessionStorage.getItem(passwordOutcomeKey) === '1' ? 'unknown' : null; }
  catch { return null; }
}

function PasswordField({ name, label, autocomplete, copy, describedBy }: {
  name: string; label: string; autocomplete: 'current-password' | 'new-password';
  copy: Copy; describedBy?: string;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="field">
      <label htmlFor={name}>{label}</label>
      <div className="password-field">
        <input id={name} name={name} type={visible ? 'text' : 'password'} required
          autoComplete={autocomplete} spellCheck={false} autoCapitalize="none" aria-describedby={describedBy} />
        <button type="button" className="icon-button" aria-label={visible ? copy.hide : copy.show}
          aria-controls={name} onClick={() => setVisible(!visible)}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
            <path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Z" />
            <circle cx="12" cy="12" r="2.5" />
            {visible && <path d="M4 20 20 4" />}
          </svg>
        </button>
      </div>
    </div>
  );
}

function App() {
  const [locale, setLocale] = useState<Locale>(readPreference('netmap.locale') === 'en' ? 'en' : 'ru');
  const [theme, setTheme] = useState<Theme>(() => {
    const saved = readPreference('netmap.theme');
    return saved === 'light' || saved === 'dark' ? saved : 'system';
  });
  const [view, setView] = useState<View>('checking');
  const [route, setRoute] = useState<Route>('/login');
  const [identity, setIdentity] = useState<Identity | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [pending, setPending] = useState<Action | null>(null);
  const [passwordOutcome, setPasswordOutcome] = useState<PasswordOutcome>(initialPasswordOutcome);
  const busy = useRef(false);
  const historyChanged = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const copy = messages[locale];

  useEffect(() => {
    document.documentElement.lang = locale;
    savePreference('netmap.locale', locale);
  }, [locale]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    savePreference('netmap.theme', theme);
  }, [theme]);

  useEffect(() => {
    if (view !== 'checking') heading.current?.focus();
  }, [view, route]);

  function applyIdentity(value: Identity, goToStart = false) {
    const destination = value.state === 'anonymous' ? '/login'
      : value.state === 'password_change_required' ? '/password'
        : !goToStart && window.location.pathname === '/password' ? '/password' : '/start';
    if (window.location.pathname !== destination) history.replaceState(null, '', destination);
    setRoute(destination);
    setIdentity(value);
    setView(value.state);
  }

  function recordPasswordOutcome(outcome: PasswordOutcome) {
    setPasswordOutcome(outcome);
    try {
      if (outcome === 'unknown') sessionStorage.setItem(passwordOutcomeKey, '1');
      else sessionStorage.removeItem(passwordOutcomeKey);
    } catch { /* The notice still works for this page. */ }
  }

  async function checkSession() {
    if (busy.current) return;
    busy.current = true;
    setView('checking');
    setFailure(null);
    try {
      const session = await request('session', 'GET');
      if (!session) throw new Error();
      const resolved = session.state === 'authenticated' ? await request('protected', 'GET') : session;
      if (!resolved) throw new Error();
      applyIdentity(resolved);
    } catch (error) {
      if (error instanceof ApiError && ['no_session', 'access_denied'].includes(error.code)) {
        applyIdentity({ state: 'anonymous', login: null });
        setFailure(error.code as Failure);
      } else {
        setIdentity(null);
        setView('unavailable');
      }
    } finally {
      busy.current = false;
      historyChanged.current = false;
    }
  }

  useEffect(() => {
    function revalidate() {
      if (busy.current) historyChanged.current = true;
      else void checkSession();
    }
    function restore(event: PageTransitionEvent) {
      if (event.persisted) window.location.reload();
    }
    function hideBeforeCaching(event: PageTransitionEvent) {
      if (event.persisted) document.body.hidden = true;
    }
    void checkSession();
    window.addEventListener('popstate', revalidate);
    window.addEventListener('pageshow', restore);
    window.addEventListener('pagehide', hideBeforeCaching);
    return () => {
      window.removeEventListener('popstate', revalidate);
      window.removeEventListener('pageshow', restore);
      window.removeEventListener('pagehide', hideBeforeCaching);
    };
  }, []);

  function navigate(destination: Route, replace = false) {
    if (busy.current || window.location.pathname === destination) return;
    if (destination === '/password' && passwordOutcome === 'confirmed') recordPasswordOutcome(null);
    if (replace) history.replaceState(null, '', destination);
    else history.pushState(null, '', destination);
    void checkSession();
  }

  async function mutate(action: Action, payload?: Record<string, string>) {
    if (busy.current) return;
    busy.current = true;
    setPending(action);
    setFailure(null);
    if (action === 'password') recordPasswordOutcome('unknown');
    let readSession = false;
    let passwordConfirmed = false;
    try {
      const result = await request(action, 'POST', payload);
      if (action === 'password') {
        if (result?.state !== 'authenticated') throw new Error();
        passwordConfirmed = true;
        recordPasswordOutcome('confirmed');
        history.replaceState(null, '', '/start');
      } else if (action === 'login' || passwordOutcome === 'confirmed') {
        recordPasswordOutcome(null);
      }
      if (result === null) {
        applyIdentity({ state: 'anonymous', login: null });
      } else if (result.state === 'authenticated') {
        const protectedIdentity = await request('protected', 'GET');
        if (!protectedIdentity) throw new Error();
        applyIdentity(protectedIdentity, true);
      } else {
        applyIdentity(result);
      }
    } catch (error) {
      if (error instanceof ApiError) {
        if (action === 'password' && !passwordConfirmed) recordPasswordOutcome(null);
        if (error.code === 'already_signed_in' || error.code === 'password_change_required') {
          readSession = true;
        } else if (failures.includes(error.code)) {
          setFailure(error.code as Failure);
          if (error.code === 'no_session' || (error.code === 'access_denied' && view !== 'anonymous')) {
            applyIdentity({ state: 'anonymous', login: null });
          }
        } else {
          setFailure('access_denied');
        }
      } else {
        setIdentity(null);
        setView('unavailable');
      }
    } finally {
      busy.current = false;
      setPending(null);
    }
    if (readSession || historyChanged.current) {
      historyChanged.current = false;
      await checkSession();
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy.current) return;
    const fields = new FormData(event.currentTarget);
    const value = (name: string) => String(fields.get(name) ?? '');
    if (view === 'anonymous') {
      const login = value('username').trim();
      const password = value('password');
      if (!login || !password) return setFailure('required');
      void mutate('login', { login, password });
    } else if (identity && identity.state !== 'anonymous' && route === '/password') {
      const current_password = value('current');
      const new_password = value('replacement');
      const confirmation = value('confirmation');
      if (!current_password || !new_password || !confirmation) return setFailure('required');
      const length = Array.from(new_password).length;
      if (length < identity.password_min || length > identity.password_max) return setFailure('password_policy');
      if (new_password !== confirmation) return setFailure('mismatch');
      void mutate('password', { current_password, new_password });
    }
  }

  const authenticated = view === 'authenticated' && identity?.state === 'authenticated';
  const restricted = view === 'password_change_required';
  const passwordForm = route === '/password' && identity?.state !== 'anonymous' && identity !== null
    ? (restricted || authenticated ? identity : null) : null;
  const start = authenticated && route === '/start';
  const titles = {
    checking: copy.checking, anonymous: copy.signIn, password_change_required: copy.change,
    authenticated: start ? copy.start : copy.change, unavailable: copy.unavailable,
  };

  return (
    <AppShell copy={copy} locale={locale} theme={theme} setLocale={setLocale} setTheme={setTheme}
      account={authenticated ? {
        login: identity.login, busy: pending !== null, atStart: start,
        start: () => navigate('/start'), change: () => navigate('/password'), logout: () => void mutate('logout'),
      } : undefined}>
      <main className={authenticated ? 'workspace-area' : 'access-area'}>
        <section className={start ? 'start-center' : 'panel'} aria-labelledby="page-title">
          <h1 id="page-title" className={start ? 'sr-only' : undefined} tabIndex={-1} ref={heading}>
            {titles[view]}
          </h1>
          {view === 'checking' && <span className="sr-only" role="status">{copy.checking}</span>}
          {view !== 'checking' && passwordOutcome === 'confirmed' && (
            <p className="notice success password-outcome" role="status">{copy.changed}</p>
          )}
          {view !== 'checking' && passwordOutcome === 'unknown' && pending !== 'password' && (
            <div className="notice error password-outcome" role="status">
              <p>{copy.passwordUnconfirmed}</p>
              {view === 'anonymous' && <p>{copy.tryNewPassword}</p>}
              {(restricted || view === 'authenticated') && <p>{copy.signOutToTryNewPassword}</p>}
            </div>
          )}
          {(view === 'anonymous' || passwordForm) && (
            <form key={route} onSubmit={submit} noValidate aria-busy={pending !== null}>
              {restricted && <p className="description">{copy.changeReason}</p>}
              {failure && <p className="notice error" role="alert">{copy[failure]}</p>}
              <fieldset disabled={pending !== null}>
                {view === 'anonymous' && <>
                  <div className="field">
                    <label htmlFor="username">{copy.login}</label>
                    <input id="username" name="username" type="text" autoComplete="username"
                      spellCheck={false} autoCapitalize="none" required />
                  </div>
                  <PasswordField name="password" label={copy.password} autocomplete="current-password" copy={copy} />
                </>}
                {passwordForm && <>
                  <input className="sr-only" name="username" value={passwordForm.login} type="text"
                    autoComplete="username" tabIndex={-1} aria-hidden="true" readOnly />
                  <PasswordField name="current" label={copy.current} autocomplete="current-password" copy={copy} />
                  <PasswordField name="replacement" label={copy.replacement} autocomplete="new-password"
                    copy={copy} describedBy="password-policy" />
                  <PasswordField name="confirmation" label={copy.confirmation} autocomplete="new-password"
                    copy={copy} describedBy="password-policy" />
                  <p className="description" id="password-policy">{copy.policy(passwordForm.password_min, passwordForm.password_max)}</p>
                </>}
                <div className="actions">
                  <button className="primary" type="submit">
                    {passwordForm ? (pending === 'password' ? copy.changing : copy.changeSubmit)
                      : (pending === 'login' ? copy.submitting : copy.submit)}
                  </button>
                  {restricted && <button type="button" onClick={() => void mutate('logout')}>
                    {pending === 'logout' ? copy.signingOut : copy.signOut}
                  </button>}
                  {authenticated && <button type="button" onClick={() => navigate('/start', true)}>{copy.cancel}</button>}
                </div>
              </fieldset>
            </form>
          )}
          {start && (
            <section className="start-task" aria-labelledby="account-task">
              <h2 id="account-task">{copy.account}</h2>
              {failure && <p className="notice error" role="alert">{copy[failure]}</p>}
              <button type="button" disabled={pending !== null} onClick={() => navigate('/password')}>
                {copy.changeSubmit}
              </button>
            </section>
          )}
          {view === 'unavailable' && (
            <div className="flow">
              <p className="notice error" role="alert">{copy.offline}</p>
              <button type="button" onClick={() => void checkSession()}>{copy.retry}</button>
            </div>
          )}
        </section>
      </main>
    </AppShell>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
