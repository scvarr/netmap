import { useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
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
  catalogs?: { menu: string; items: { label: string; open: () => void }[] };
  libraries?: { menu: string; category: string; open: () => void };
  networks: { label: string; open: () => void };
  start: () => void; settings: () => void; change: () => void; logout: () => void;
};

function CommandPopup({ id, label, name, alignEnd = false, busy, children }: {
  id: string; label: string; name?: string; alignEnd?: boolean; busy: boolean;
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

  useLayoutEffect(() => {
    if (!open) return;
    const root = container.current!;
    const button = trigger.current!;
    const menu = popup.current!;
    const viewport = window.visualViewport;
    function place() {
      const bounds = button.getBoundingClientRect();
      const anchor = root.getBoundingClientRect();
      const styles = getComputedStyle(root);
      const margin = Number.parseFloat(styles.getPropertyValue('--space')) || 0;
      const gap = Number.parseFloat(styles.getPropertyValue('--gap')) || 0;
      const left = (viewport?.offsetLeft ?? 0) + margin;
      const right = left + (viewport?.width ?? document.documentElement.clientWidth) - 2 * margin;
      const top = (viewport?.offsetTop ?? 0) + margin;
      const bottom = top + (viewport?.height ?? document.documentElement.clientHeight) - 2 * margin;
      menu.style.setProperty('--popup-max-width', Math.max(0, right - left) + 'px');
      const width = menu.getBoundingClientRect().width;
      const start = alignEnd ? bounds.right - width : bounds.left;
      menu.style.setProperty('--popup-left', Math.max(left, Math.min(start, right - width)) - anchor.left + 'px');
      const below = bottom - anchor.bottom - gap;
      const above = anchor.top - top - gap;
      const opensAbove = below < menu.scrollHeight && above > below;
      menu.dataset.above = String(opensAbove);
      menu.style.setProperty('--popup-max-height', Math.max(0, opensAbove ? above : below) + 'px');
    }
    place();
    menu.querySelector<HTMLElement>('button, [tabindex="-1"]')?.focus();
    function outside(event: PointerEvent) {
      if (event.target instanceof Node && !container.current?.contains(event.target)) dismiss();
    }
    const observer = new ResizeObserver(place);
    observer.observe(root);
    observer.observe(menu);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place);
    viewport?.addEventListener('resize', place);
    viewport?.addEventListener('scroll', place);
    document.addEventListener('pointerdown', outside);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place);
      viewport?.removeEventListener('resize', place);
      viewport?.removeEventListener('scroll', place);
      document.removeEventListener('pointerdown', outside);
    };
  }, [open, alignEnd]);

  return (
    <div className="command-popup" data-align-end={alignEnd || undefined} ref={container}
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
        <span className={roots || tab.workspaceId ? 'root-tab-label' : undefined}>{tab.label}</span>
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
            {account.catalogs && <CommandPopup id="catalog-actions" label={account.catalogs.menu} busy={account.busy}>
              {(run) => account.catalogs?.items.map(({ label, open }) =>
                <button key={label} type="button" onClick={() => run(open)}>{label}</button>)}
            </CommandPopup>}
            {account.libraries && <CommandPopup id="library-actions" label={account.libraries.menu} busy={account.busy}>
              {(run) => <button type="button" onClick={() => run(account.libraries!.open)}>{account.libraries!.category}</button>}
            </CommandPopup>}
            {account.administration.length > 0 && <CommandPopup id="administration-actions"
              label={administrationMessages[locale].menu} busy={account.busy}>
              {(run) => account.administration.map((entry) => <button type="button" key={entry.label}
                onClick={() => run(entry.open)}>{entry.label}</button>)}
            </CommandPopup>}
            <CommandPopup id="window-actions" label={copy.windows} busy={account.busy}>
              {(run) => account.tabs.length ? account.tabs.map((tab) => <div className="window-actions-row"
                data-active={tab.active} key={tab.id}>
                <button type="button" className="command window-activate" aria-current={tab.active || undefined}
                  title={tab.workspaceId ? tab.label + ' (' + tab.workspaceId + ')' : undefined}
                  aria-disabled={account.busy || undefined} onClick={() => run(tab.open)}>{tab.label}
                  {tab.identifier && <> <span className="workspace-identifier">[{tab.identifier}]</span></>}
                </button>
                {tab.close && <TabCloseButton label={tab.closeLabel} busy={account.busy} onClick={() => run(tab.close!)} />}
              </div>) : <p className="popup-note" tabIndex={-1}>{copy.noWindows}</p>}
            </CommandPopup>
            <button type="button" className="command" aria-disabled={account.busy || undefined}
              onClick={account.settings}>{copy.settings}</button>
          </nav>
          <CommandPopup id="user-actions" label={account.login} alignEnd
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
