import { useEffect, useRef, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { AppShell, WorkTabs, settingsPanelId, settingsTabId, type WorkTab } from './app-shell';
import { Administration, hasPendingAdministration, type AdministrationSection } from './administration';
import { administrationMessages } from './administration-i18n';
import { messages, type Copy, type Locale, type Theme } from './i18n';
import { SettingsFeedback, SettingsSurface } from './settings-surface';
import { pendingPolicyIntent } from './security-settings';
import { securityMessages } from './security-i18n';
import { useUserSettings } from './user-settings';
import './style.css';

type View = 'checking' | 'anonymous' | 'password_change_required' | 'authenticated' | 'unavailable';
type Identity = { state: 'anonymous'; login: null } | {
  state: 'password_change_required' | 'authenticated'; login: string; password_min: number; password_max: number;
  settings_context?: string;
  can_manage_auth_policy?: boolean;
  can_manage_users?: boolean;
  can_manage_groups?: boolean;
};
type Failure = 'invalid_credentials' | 'rate_limited' | 'current_password_invalid' | 'current_password_rate_limited' | 'password_policy'
  | 'password_unchanged' | 'no_session' | 'access_denied' | 'invalid_request' | 'required' | 'mismatch';
type Action = 'login' | 'password' | 'logout';
const administrationRoutes = { users: '/administration/users', groups: '/administration/groups' } as const;
type Route = '/login' | '/password' | '/start' | '/settings' | typeof administrationRoutes[AdministrationSection];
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
  const [browserLocale, setBrowserLocale] = useState<Locale>(readPreference('netmap.locale') === 'en' ? 'en' : 'ru');
  const [browserTheme, setBrowserTheme] = useState<Theme>(() => {
    const saved = readPreference('netmap.theme');
    return saved === 'light' || saved === 'dark' ? saved : 'system';
  });
  const [view, setView] = useState<View>('checking');
  const [route, setRoute] = useState<Route>('/login');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [administrationOpen, setAdministrationOpen] = useState<AdministrationSection[]>([]);
  const [administrationFilters, setAdministrationFilters] = useState({ users: '', groups: '' });
  const closingAdministration = useRef<AdministrationSection | null>(null);
  const closingSettings = useRef(false);
  const policyDraft = useRef(false);
  const [policyNotice, setPolicyNotice] = useState<'discarded' | 'signInToCheck' | null>(null);
  const sessionContext = useRef<string | null>(null);
  const [identity, setIdentity] = useState<Identity | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [pending, setPending] = useState<Action | null>(null);
  const [revalidating, setRevalidating] = useState(false);
  const [passwordOutcome, setPasswordOutcome] = useState<PasswordOutcome>(initialPasswordOutcome);
  const busy = useRef(false);
  const historyChanged = useRef(false);
  const lastPath = useRef(window.location.pathname);
  const authChanged = useRef(false);
  const authChannel = useRef<BroadcastChannel | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const userSettings = useUserSettings(invalidateSession);
  const settings = {
    ...userSettings,
    change: (change: Parameters<typeof userSettings.change>[0]) => {
      if (!busy.current) userSettings.change(change);
    },
  };
  const authenticated = view === 'authenticated' && identity?.state === 'authenticated';
  const personalLocale = settings.state?.effective.find(({ id }) => id === 'ui.locale')?.value;
  const personalTheme = settings.state?.effective.find(({ id }) => id === 'ui.theme')?.value;
  const locale = authenticated ? (personalLocale === 'en' ? 'en' : 'ru') : browserLocale;
  const theme = authenticated ? (personalTheme === 'light' || personalTheme === 'dark' ? personalTheme : 'system') : browserTheme;
  const copy = messages[locale];
  const administrationCopy = administrationMessages[locale];

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    if (view !== 'checking') heading.current?.focus();
  }, [view, route, identity?.state === 'authenticated' ? identity.settings_context : undefined]);

  function applyIdentity(value: Identity, goToStart = false) {
    const path = window.location.pathname;
    const permitted = value.state === 'authenticated' ? availableAdministration(value) : [];
    const requested = permitted.find((section) => administrationRoutes[section] === path);
    const context = value.state === 'authenticated' ? value.settings_context ?? null : null;
    const sameContext = context !== null && context === sessionContext.current;
    const recoverySection = !sameContext && value.state === 'authenticated' && hasPendingAdministration(value.login)
      ? permitted[0] : undefined;
    const recoverPolicy = value.state === 'authenticated' && value.can_manage_auth_policy &&
      pendingPolicyIntent(value.login) && value.settings_context !== sessionContext.current;
    const destination = value.state === 'anonymous' ? '/login'
      : value.state === 'password_change_required' ? '/password'
        : recoverPolicy ? '/settings'
        : requested ? administrationRoutes[requested]
        : recoverySection ? administrationRoutes[recoverySection]
        : !goToStart && (path === '/password' || path === '/settings') ? path : '/start';
    if (window.location.pathname !== destination) history.replaceState(null, '', destination);
    lastPath.current = destination;
    const keepSettingsOpen = sameContext && !closingSettings.current;
    const closed = closingAdministration.current;
    closingAdministration.current = null;
    setAdministrationFilters((filters) => ({
      users: sameContext && closed !== 'users' && permitted.includes('users') ? filters.users : '',
      groups: sameContext && closed !== 'groups' && permitted.includes('groups') ? filters.groups : '',
    }));
    const revealed = permitted.find((section) => administrationRoutes[section] === destination);
    setAdministrationOpen((open) => {
      const keep = sameContext ? open.filter((section) => section !== closed && permitted.includes(section)) : [];
      return revealed && !keep.includes(revealed) ? [...keep, revealed] : keep;
    });
    if (context !== sessionContext.current || value.state !== 'authenticated' || !value.can_manage_auth_policy) {
      endPolicyDraft();
    }
    if (value.state === 'authenticated') {
      setPolicyNotice((notice) => notice === 'signInToCheck' ? null : notice);
    }
    sessionContext.current = context;
    closingSettings.current = false;
    setSettingsOpen((open) => destination === '/settings' || (keepSettingsOpen && open));
    setRoute(destination);
    setIdentity(value);
    setView(value.state);
    settings.activate(context);
  }

  function endPolicyDraft() {
    if (policyDraft.current) {
      policyDraft.current = false;
      setPolicyNotice('discarded');
    }
  }

  function allowDiscardPolicyDraft() {
    if (!policyDraft.current) return true;
    if (!window.confirm(securityMessages[locale].discard)) return false;
    return true;
  }

  function clearProtectedContext() {
    endPolicyDraft();
    sessionContext.current = null;
    closingSettings.current = false;
    setSettingsOpen(false);
    setAdministrationOpen([]);
    setAdministrationFilters({ users: '', groups: '' });
    settings.activate(null);
    setIdentity(null);
  }

  function invalidateSession() {
    clearProtectedContext();
    setView('checking');
    if (busy.current) authChanged.current = true;
    else void checkSession();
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
    setRevalidating(true);
    try {
      const session = await request('session', 'GET');
      if (!session) throw new Error();
      let resolved = session;
      if (session.state === 'authenticated') {
        try {
          const protectedIdentity = await request('protected', 'GET');
          if (!protectedIdentity) throw new Error();
          resolved = protectedIdentity;
        } catch (error) {
          if (!(error instanceof ApiError) || error.code !== 'password_change_required') throw error;
          const restricted = await request('session', 'GET');
          if (!restricted || restricted.state === 'authenticated') throw error;
          resolved = restricted;
        }
      }
      if (!authChanged.current) {
        setFailure(null);
        applyIdentity(resolved);
      }
    } catch (error) {
      if (authChanged.current) return;
      if (error instanceof ApiError && ['no_session', 'access_denied'].includes(error.code)) {
        applyIdentity({ state: 'anonymous', login: null });
        setFailure(error.code as Failure);
      } else {
        clearProtectedContext();
        setView('unavailable');
      }
    } finally {
      busy.current = false;
      historyChanged.current = false;
      if (authChanged.current) {
        authChanged.current = false;
        void checkSession();
      } else {
        setRevalidating(false);
      }
    }
  }

  useEffect(() => {
    function revalidate() {
      const path = window.location.pathname;
      if (path === lastPath.current) return;
      lastPath.current = path;
      if (busy.current) historyChanged.current = true;
      else void checkSession();
    }
    function restore(event: PageTransitionEvent) {
      if (event.persisted) window.location.reload();
    }
    const channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('netmap.auth');
    authChannel.current = channel;
    channel?.addEventListener('message', invalidateSession);
    function hideBeforeCaching(event: PageTransitionEvent) {
      if (event.persisted) document.body.hidden = true;
    }
    function beforeUnload(event: BeforeUnloadEvent) {
      if (!policyDraft.current) return;
      event.preventDefault();
      event.returnValue = '';
    }
    void checkSession();
    window.addEventListener('beforeunload', beforeUnload);
    window.addEventListener('popstate', revalidate);
    window.addEventListener('pageshow', restore);
    window.addEventListener('pagehide', hideBeforeCaching);
    return () => {
      channel?.close();
      window.removeEventListener('beforeunload', beforeUnload);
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
    lastPath.current = destination;
    void checkSession();
  }

  function closeSettings() {
    if (busy.current || !allowDiscardPolicyDraft()) return;
    policyDraft.current = false;
    if (route === '/settings') {
      closingSettings.current = true;
      navigate('/start');
    } else {
      setSettingsOpen(false);
      heading.current?.focus();
    }
  }

  function closeAdministration(section: AdministrationSection) {
    if (busy.current) return;
    if (route === administrationRoutes[section]) {
      closingAdministration.current = section;
      navigate('/start');
    } else {
      setAdministrationOpen((open) => open.filter((entry) => entry !== section));
      setAdministrationFilters((filters) => ({ ...filters, [section]: '' }));
      heading.current?.focus();
    }
  }

  async function mutate(action: Action, payload?: Record<string, string>) {
    if (busy.current || (action === 'logout' && !allowDiscardPolicyDraft())) return;
    busy.current = true;
    if (action !== 'login') settings.activate(null);
    setPending(action);
    setFailure(null);
    if (action === 'password') recordPasswordOutcome('unknown');
    let readSession = false;
    let passwordConfirmed = false;
    try {
      const result = await request(action, 'POST', payload);
      authChannel.current?.postMessage('changed');
      if (action === 'password') {
        if (result?.state !== 'authenticated') throw new Error();
        passwordConfirmed = true;
        recordPasswordOutcome('confirmed');
        history.replaceState(null, '', '/start');
      } else if (action === 'login' || passwordOutcome === 'confirmed') {
        recordPasswordOutcome(null);
      }
      if (result === null) {
        policyDraft.current = false;
        applyIdentity({ state: 'anonymous', login: null });
      } else if (result.state === 'authenticated') {
        const protectedIdentity = await request('protected', 'GET');
        if (!protectedIdentity) throw new Error();
        if (!authChanged.current) applyIdentity(protectedIdentity, true);
      } else {
        applyIdentity(result);
      }
    } catch (error) {
      if (error instanceof ApiError) {
        if (action !== 'login' && identity?.state === 'authenticated' && !authChanged.current) {
          settings.activate(identity.settings_context ?? null);
        }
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
        authChannel.current?.postMessage('changed');
        clearProtectedContext();
        setView('unavailable');
      }
    } finally {
      busy.current = false;
      setPending(null);
    }
    if (readSession) {
      authChanged.current = false;
      historyChanged.current = false;
      invalidateSession();
    } else if (historyChanged.current || authChanged.current) {
      authChanged.current = false;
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
      if (new_password !== confirmation) return setFailure('mismatch');
      void mutate('password', { current_password, new_password });
    }
  }

  const restricted = view === 'password_change_required';
  const passwordForm = route === '/password' && identity?.state !== 'anonymous' && identity !== null
    ? (restricted || authenticated ? identity : null) : null;
  const start = authenticated && route === '/start';
  const atSettings = authenticated && route === '/settings';
  const administration = authenticated ? availableAdministration(identity) : [];
  const adminSection = administration.find((section) => route === administrationRoutes[section]);
  const localControls = view === 'anonymous' || restricted || view === 'unavailable';
  const authBusy = pending !== null || revalidating;
  const titles = {
    checking: copy.checking, anonymous: copy.signIn, password_change_required: copy.change,
    authenticated: start ? copy.start : atSettings ? copy.settings : adminSection ? administrationCopy[adminSection] : copy.change,
    unavailable: copy.unavailable,
  };
  const tabs: WorkTab[] = [
    ...(settingsOpen ? [{ id: settingsTabId, panel: settingsPanelId, label: copy.settings,
      closeLabel: copy.closeSettings, active: atSettings, open: () => navigate('/settings'), close: closeSettings }] : []),
    ...administrationOpen.map((section) => ({
      id: `administration-${section}-tab`, panel: `administration-${section}-panel`, label: administrationCopy[section],
      closeLabel: section === 'users' ? administrationCopy.closeUsers : administrationCopy.closeGroups,
      active: adminSection === section, open: () => navigate(administrationRoutes[section]),
      close: () => closeAdministration(section),
    })),
  ];

  return (
    <AppShell copy={copy} locale={locale} theme={theme} preferencesDisabled={!localControls}
      setLocale={(value) => { setBrowserLocale(value); savePreference('netmap.locale', value); }}
      setTheme={(value) => { setBrowserTheme(value); savePreference('netmap.theme', value); }}
      account={authenticated ? {
        login: identity.login, busy: authBusy, atStart: start, tabs,
        administration: administration.map((section) => ({
          label: administrationCopy[section], open: () => navigate(administrationRoutes[section]),
        })),
        settings: () => navigate('/settings'),
        start: () => navigate('/start'), change: () => navigate('/password'), logout: () => void mutate('logout'),
      } : undefined}>
      <main className={authenticated ? 'workspace-area' : 'access-area'}>
        {authenticated && <WorkTabs tabs={tabs} name={copy.windows} busy={authBusy} />}
        {authenticated && !atSettings && <div className="settings-feedback"><SettingsFeedback settings={settings} copy={copy} /></div>}
        <section key={authenticated ? identity.settings_context : view}
          className={start ? 'start-center' : atSettings || adminSection ? 'settings-page' : 'panel'} aria-labelledby="page-title">
          <h1 id="page-title" className={start || atSettings || adminSection ? 'sr-only' : undefined} tabIndex={-1} ref={heading}>
            {titles[view]}
          </h1>
          {view === 'checking' && <span className="sr-only" role="status">{copy.checking}</span>}
          {view !== 'checking' && !atSettings && passwordOutcome === 'confirmed' && (
            <p className="notice success password-outcome" role="status">{copy.changed}</p>
          )}
          {view !== 'checking' && passwordOutcome === 'unknown' && pending !== 'password' && (
            <div className="notice error password-outcome" role="status">
              <p>{copy.passwordUnconfirmed}</p>
              {view === 'anonymous' && <p>{copy.tryNewPassword}</p>}
              {(restricted || view === 'authenticated') && <p>{copy.signOutToTryNewPassword}</p>}
            </div>
          )}
          {policyNotice && view !== 'checking' && (
            <div className="notice policy-notice" role="status">
              <p>{securityMessages[locale][policyNotice]}</p>
              <button type="button" onClick={() => setPolicyNotice(null)}>{securityMessages[locale].dismiss}</button>
            </div>
          )}
          {(view === 'anonymous' || passwordForm) && (
            <form key={route} onSubmit={submit} noValidate aria-busy={pending !== null}>
              {restricted && <p className="description">{copy.changeReason}</p>}
              {failure && <p className="notice error" role="alert">{copy[failure]}</p>}
              <fieldset disabled={authBusy}>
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
          {authenticated && settingsOpen && (
            <div id={settingsPanelId} role="tabpanel" aria-labelledby={settingsTabId} hidden={!atSettings}>
              <SettingsSurface settings={settings} copy={copy} locale={locale} readOnly={authBusy}
                security={identity.can_manage_auth_policy && identity.settings_context ? {
                  login: identity.login,
                  context: identity.settings_context,
                  onDraftChange: (hasDraft) => { policyDraft.current = hasDraft; },
                  onSessionChanged: (revoked) => {
                    if (revoked) authChannel.current?.postMessage('changed');
                    if (pendingPolicyIntent(identity.login) && !policyDraft.current) setPolicyNotice('signInToCheck');
                    invalidateSession();
                  },
                } : undefined} />
            </div>
          )}
          {authenticated && administrationOpen.map((section) => <div key={section}
            id={`administration-${section}-panel`} role="tabpanel" aria-labelledby={`administration-${section}-tab`}
            hidden={adminSection !== section}>
            {adminSection === section && identity.settings_context && <Administration
              section={section} login={identity.login} context={identity.settings_context}
              filter={administrationFilters[section]} setFilter={(filter) => {
                setAdministrationFilters((filters) => ({ ...filters, [section]: filter }));
              }}
              locale={locale} readOnly={authBusy} onSessionChanged={invalidateSession} />}
          </div>)}
          {start && failure && <p className="notice error" role="alert">{copy[failure]}</p>}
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

function availableAdministration(identity: Extract<Identity, { login: string }>): AdministrationSection[] {
  const sections: AdministrationSection[] = [];
  if (identity.can_manage_users) sections.push('users');
  if (identity.can_manage_groups) sections.push('groups');
  return sections;
}

createRoot(document.getElementById('root')!).render(<App />);
