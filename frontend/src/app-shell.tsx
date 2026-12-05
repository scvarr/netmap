import { useEffect, useRef, useState, type ReactNode } from 'react';
import { version } from '../package.json';
import type { Copy, Locale, Theme } from './i18n';
import { PreferenceOptions } from './settings-surface';

type Account = {
  login: string; busy: boolean; atStart: boolean; atSettings: boolean;
  start: () => void; settings: () => void; change: () => void; logout: () => void;
};

function UserMenu({ account, copy }: { account: Account; copy: Copy }) {
  const [open, setOpen] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const firstAction = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    firstAction.current?.focus();
    function dismiss(event: PointerEvent) {
      if (event.target instanceof Node && !container.current?.contains(event.target)) {
        trigger.current?.focus();
        setOpen(false);
      }
    }
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [open]);

  return (
    <div className="user-menu" ref={container}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) {
          event.preventDefault();
          trigger.current?.focus();
          setOpen(false);
        }
      }}>
      <button ref={trigger} className="user-trigger" type="button" aria-expanded={open}
        aria-controls="user-actions" aria-label={`${copy.userMenu}: ${account.login}`}
        disabled={account.busy} onClick={() => setOpen(!open)}>
        <span>{account.login}</span>
      </button>
      <div id="user-actions" className="user-actions" hidden={!open}>
        <div className="account-summary"><strong>{account.login}</strong><span>{copy.localAccount}</span></div>
        <button ref={firstAction} type="button" onClick={() => { setOpen(false); account.change(); }}>{copy.changeSubmit}</button>
        <button type="button" onClick={() => {
          trigger.current?.focus();
          setOpen(false);
          account.settings();
        }}>{copy.personalSettings}</button>
        <button type="button" onClick={() => { setOpen(false); account.logout(); }}>{copy.signOut}</button>
      </div>
    </div>
  );
}

export function AppShell({ account, copy, locale, theme, localeValues, themeValues,
  preferencesDisabled, setLocale, setTheme, children }: {
  account?: Account; copy: Copy; locale: Locale; theme: Theme; setLocale: (locale: Locale) => void;
  localeValues: readonly Locale[]; themeValues: readonly Theme[]; preferencesDisabled: boolean;
  setTheme: (theme: Theme) => void; children: ReactNode;
}) {
  return (
    <div className={account ? 'shell application' : 'shell'}>
      <header className="topbar">
        <div className="app-navigation">
          <div className="brand">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
              <path d="M6 17 12 6l6 11M6 17h12" />
              <circle cx="12" cy="6" r="2.4" /><circle cx="6" cy="17" r="2.4" /><circle cx="18" cy="17" r="2.4" />
            </svg>
            <span>NetMap</span>
          </div>
          {account && <a className="start-link" href="/start" aria-current={account.atStart ? 'page' : undefined}
            aria-disabled={account.busy || undefined} onClick={(event) => {
              if (account.busy) event.preventDefault();
              else if (!event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
                event.preventDefault();
                account.start();
              }
            }}>{copy.start}</a>}
          {account?.atSettings && (
            <a className="start-link" href="/settings" aria-current="page" onClick={(event) => {
              if (!event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) event.preventDefault();
            }}>{copy.settings}</a>
          )}
        </div>
        <div className="preferences">
          <label>{copy.language}
            <select value={localeValues.length ? locale : ''} disabled={preferencesDisabled}
              onChange={(event) => setLocale(event.target.value as Locale)}>
              {!localeValues.length && <option value="">—</option>}
              <PreferenceOptions values={localeValues} copy={copy} />
            </select>
          </label>
          <label>{copy.theme}
            <select value={themeValues.length ? theme : ''} disabled={preferencesDisabled}
              onChange={(event) => setTheme(event.target.value as Theme)}>
              {!themeValues.length && <option value="">—</option>}
              <PreferenceOptions values={themeValues} copy={copy} />
            </select>
          </label>
          {account && <UserMenu account={account} copy={copy} />}
        </div>
      </header>
      {children}
      <footer>
        {account && <span>{copy.sessionActive}</span>}
        <span>{copy.version} {version}</span>
      </footer>
    </div>
  );
}
