import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { version } from '../package.json';
import type { Copy, Locale, Theme } from './i18n';
import { PreferenceOptions } from './settings-surface';

export const settingsTabId = 'settings-tab';
export const settingsPanelId = 'settings-panel';

type Account = {
  login: string; busy: boolean; atStart: boolean; atSettings: boolean; settingsOpen: boolean;
  start: () => void; settings: () => void; closeSettings: () => void; change: () => void; logout: () => void;
};

function CommandPopup({ id, label, name, className, busy, children }: {
  id: string; label: string; name?: string; className: string; busy: boolean;
  children: (run: (action: () => void) => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);

  function dismiss() {
    trigger.current?.focus();
    setOpen(false);
  }

  useEffect(() => {
    if (!open) return;
    popup.current?.querySelector<HTMLElement>('button, [tabindex="-1"]')?.focus();
    function outside(event: PointerEvent) {
      if (event.target instanceof Node && !container.current?.contains(event.target)) dismiss();
    }
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);

  return (
    <div className={`command-popup ${className}`} ref={container}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) {
          event.preventDefault();
          dismiss();
        }
      }}>
      <button ref={trigger} className="command popup-trigger" type="button" aria-expanded={open}
        aria-controls={id} aria-label={name} aria-disabled={busy || undefined}
        onClick={() => { if (!busy) setOpen(!open); }}>
        <span>{label}</span>
      </button>
      <div id={id} ref={popup} className="popup-actions" hidden={!open}>
        {children((action) => {
          dismiss();
          if (!busy) action();
        })}
      </div>
    </div>
  );
}

function followStart(event: MouseEvent<HTMLAnchorElement>, account: Account) {
  if (account.busy) event.preventDefault();
  else if (!event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
    event.preventDefault();
    account.start();
  }
}

export function AppShell({ account, copy, locale, theme, preferencesDisabled, setLocale, setTheme, children }: {
  account?: Account; copy: Copy; locale: Locale; theme: Theme; preferencesDisabled: boolean;
  setLocale: (locale: Locale) => void; setTheme: (theme: Theme) => void; children: ReactNode;
}) {
  const brand = <>
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
      <path d="M6 17 12 6l6 11M6 17h12" />
      <circle cx="12" cy="6" r="2.4" /><circle cx="6" cy="17" r="2.4" /><circle cx="18" cy="17" r="2.4" />
    </svg>
    <span>NetMap</span>
  </>;

  return (
    <div className={account ? 'shell application' : 'shell'}>
      <header className="topbar">
        {account ? <>
          <nav className="app-navigation" aria-label="NetMap">
            <a className="brand command" href="/start" aria-current={account.atStart ? 'page' : undefined}
              aria-disabled={account.busy || undefined} onClick={(event) => followStart(event, account)}>{brand}</a>
            <button type="button" className="command" aria-disabled={account.busy || undefined}
              onClick={account.settings}>{copy.settings}</button>
            <CommandPopup id="window-actions" label={copy.windows} className="windows-menu" busy={account.busy}>
              {(run) => account.settingsOpen ? <>
                <button type="button" aria-current={account.atSettings || undefined}
                  onClick={() => run(account.settings)}>{copy.settings}</button>
                <button type="button" onClick={() => run(account.closeSettings)}>{copy.closeSettings}</button>
              </> : <p className="popup-note" tabIndex={-1}>{copy.noWindows}</p>}
            </CommandPopup>
          </nav>
          <CommandPopup id="user-actions" label={account.login} className="user-menu"
            name={`${copy.userMenu}: ${account.login}`} busy={account.busy}>
            {(run) => <>
              <div className="account-summary"><strong>{account.login}</strong><span>{copy.localAccount}</span></div>
              <button type="button" onClick={() => run(account.change)}>{copy.changeSubmit}</button>
              <button type="button" onClick={() => run(account.logout)}>{copy.signOut}</button>
            </>}
          </CommandPopup>
        </> : <>
          <div className="brand">{brand}</div>
          <div className="preferences">
            <label>{copy.language}
              <select value={locale} disabled={preferencesDisabled}
                onChange={(event) => setLocale(event.target.value as Locale)}>
                <PreferenceOptions values={['ru', 'en']} copy={copy} />
              </select>
            </label>
            <label>{copy.theme}
              <select value={theme} disabled={preferencesDisabled}
                onChange={(event) => setTheme(event.target.value as Theme)}>
                <PreferenceOptions values={['system', 'light', 'dark']} copy={copy} />
              </select>
            </label>
          </div>
        </>}
      </header>
      {children}
      <footer>
        {account && <span>{copy.sessionActive}</span>}
        <span>{copy.version} {version}</span>
      </footer>
    </div>
  );
}
