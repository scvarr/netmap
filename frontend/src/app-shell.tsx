import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { version } from '../package.json';
import { administrationMessages } from './administration-i18n';
import type { Copy, Locale, Theme } from './i18n';
import { PreferenceOptions } from './settings-surface';

export const settingsTabId = 'settings-tab';
export const settingsPanelId = 'settings-panel';

export type WorkTab = {
  id: string; panel: string; label: string; active: boolean;
  workspaceId?: string; identifier?: string;
  open: () => void;
} & (
  | { closeLabel: string; close: () => void }
  | { closeLabel?: never; close?: never }
);

type Account = {
  login: string; busy: boolean; atStart: boolean; tabs: WorkTab[];
  administration: { label: string; open: () => void }[];
  catalogs?: { menu: string; label: string; open: () => void };
  networks: { label: string; open: () => void };
  start: () => void; settings: () => void; change: () => void; logout: () => void;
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

function TabCloseButton({ label, busy, onClick }: { label: string; busy: boolean; onClick: () => void }) {
  return <button type="button" className="command tab-close" aria-label={label} title={label}
    aria-disabled={busy || undefined} onClick={onClick}>
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true">
      <path d="m4 4 8 8m0-8-8 8" />
    </svg>
  </button>;
}

export function WorkTabs({ tabs, name, busy, roots = false }: { tabs: WorkTab[]; name: string; busy: boolean; roots?: boolean }) {
  if (!tabs.length) return null;
  return <div className={roots ? 'work-tabs root-tabs' : 'work-tabs'} role="tablist" aria-label={name}
    onKeyDown={(event) => {
      if (!(event.target instanceof HTMLElement) || event.target.getAttribute('role') !== 'tab') return;
      const current = tabs.findIndex((tab) => tab.id === (event.target as HTMLElement).id);
      const offset = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
      const next = event.key === 'Home' ? tabs[0] : event.key === 'End' ? tabs[tabs.length - 1]
        : offset ? tabs[(current + offset + tabs.length) % tabs.length] : undefined;
      if (next) {
        event.preventDefault();
        document.getElementById(next.id)?.focus();
      }
    }}>
    {tabs.map((tab) => <div className="work-tab" data-active={tab.active} key={tab.id}>
      <button type="button" className="command" role="tab" id={tab.id} aria-selected={tab.active}
        aria-controls={tab.panel} title={tab.workspaceId ? `${tab.label} (${tab.workspaceId})` : tab.label}
        aria-description={tab.workspaceId} aria-disabled={busy || undefined} onClick={tab.open}>
        <span className={roots ? 'root-tab-label' : undefined}>{tab.label}</span>
        {tab.identifier && <> <span className="workspace-identifier">[{tab.identifier}]</span></>}
      </button>
      {tab.close && <TabCloseButton label={tab.closeLabel} busy={busy} onClick={tab.close} />}
    </div>)}
  </div>;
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
              onClick={account.networks.open}>{account.networks.label}</button>
            {account.catalogs && <CommandPopup id="catalog-actions" label={account.catalogs.menu}
              className="catalog-menu" busy={account.busy}>
              {(run) => <button type="button" onClick={() => run(account.catalogs!.open)}>{account.catalogs!.label}</button>}
            </CommandPopup>}
            {account.administration.length > 0 && <CommandPopup id="administration-actions"
              label={administrationMessages[locale].menu} className="administration-menu" busy={account.busy}>
              {(run) => account.administration.map((entry) => <button type="button" key={entry.label}
                onClick={() => run(entry.open)}>{entry.label}</button>)}
            </CommandPopup>}
            <CommandPopup id="window-actions" label={copy.windows} className="windows-menu" busy={account.busy}>
              {(run) => account.tabs.length ? account.tabs.map((tab) => <div className="window-actions-row"
                data-active={tab.active} key={tab.id}>
                <button type="button" className="command window-activate" aria-current={tab.active || undefined}
                  aria-disabled={account.busy || undefined} onClick={() => run(tab.open)}>{tab.label}</button>
                {tab.close && <TabCloseButton label={tab.closeLabel} busy={account.busy} onClick={() => run(tab.close!)} />}
              </div>) : <p className="popup-note" tabIndex={-1}>{copy.noWindows}</p>}
            </CommandPopup>
            <button type="button" className="command" aria-disabled={account.busy || undefined}
              onClick={account.settings}>{copy.settings}</button>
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
