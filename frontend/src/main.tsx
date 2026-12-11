import { useEffect, useRef, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { AppShell, WorkTabs, settingsPanelId, settingsTabId, type WorkTab } from './app-shell';
import { Administration, hasPendingAdministration, type AdministrationSection } from './administration';
import { administrationMessages } from './administration-i18n';
import { messages, type Copy, type Locale, type Theme } from './i18n';
import { SettingsFeedback, SettingsSurface } from './settings-surface';
import { catalogForPath, catalogs, catalogRoutes, pendingLibrary, useLibraryAuthority, type Catalog, type CatalogRoute } from './library-api';
import { catalogMessages, libraryMessages } from './library-i18n';
import { pendingTransceiver, transceiverForPath, transceiverPath, transceiverRoute,
  type ConstructionReference, type LifecycleCommand, type TransceiverRoute } from './transceiver-api';
import { TransceiverConfirm } from './transceiver-controls';
import { TransceiverEditor } from './transceiver-editor';
import { transceiverMessages } from './transceiver-i18n';
import { forgetTransceiverQuery, TransceiverLibrary } from './transceiver-library';
import { LibrarySurface } from './library-surface';
import { forgetCatalogQueries } from './port-type-query';
import { pendingPolicyIntent } from './security-settings';
import { securityMessages } from './security-i18n';
import { useUserSettings } from './user-settings';
import {
  hasPendingWorkspace, openWorkspacesBatchLimit, sessionDenied, useWorkspaceOperation, WorkspaceError, workspacePermissions,
  workspaceRequest,
  type AppliedWorkspace, type SystemMap, type Workspace, type WorkspaceStateFilter,
} from './workspace-api';
import { workspaceMessages } from './workspace-i18n';
import { forgetAccessOutcome, forgetSessionAccessOutcomes, WorkspaceAccessSurface } from './workspace-access-surface';
import {
  isWorkspaceUnavailable, WorkspaceDirectory, WorkspaceOperationNotice, WorkspaceProperties, WorkspaceStatus, workspaceLocation,
  workspaceIdentifiers, workspacePath, type DirectoryPermissions, type WorkspaceDraft, type WorkspaceRoute,
  type WorkspaceSurface,
} from './workspace-surfaces';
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
type ApplicationRoute = '/start' | '/settings' | '/workspaces' | CatalogRoute | TransceiverRoute | typeof administrationRoutes[AdministrationSection];
type Route = '/login' | '/password' | ApplicationRoute | WorkspaceRoute;
type WorkspaceRoot = { data: SystemMap; tabs: WorkspaceSurface[]; surface: WorkspaceSurface | null };
type WorkspaceRead = { id?: string; batchResult?: Workspace | null };
type CheckedWorkspace = {
  route: WorkspaceRoute; id: string; surface: WorkspaceSurface | null; data: SystemMap | null;
  error?: 'workspace_unavailable' | 'accessUnavailable' | 'unavailable';
};
const workspaceAccessCheckIntervalMs = 15_000;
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
  const [directoryOpen, setDirectoryOpen] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState<Catalog[]>([]);
  const requestedLibrary = useRef<{ catalog: Catalog; search: string } | null>(null);
  const requestedTransceiver = useRef<{ route: TransceiverRoute; search: string } | undefined>(undefined);
  const [transceiverTabs, setTransceiverTabs] = useState<TransceiverRoute[]>([]);
  const [transceiverNames, setTransceiverNames] = useState<Record<string, string>>({});
  const [createdTransceivers, setCreatedTransceivers] = useState<Record<string, { duplicate: boolean }>>({});
  const [transceiverVersion, setTransceiverVersion] = useState(0);
  const [removedTransceivers, setRemovedTransceivers] = useState<ReadonlySet<string>>(new Set());
  const [transceiverLifecycle, setTransceiverLifecycle] = useState<{ id: string; action: LifecycleCommand['action'] }>();
  const [closeTransceiver, setCloseTransceiver] = useState<{ route: TransceiverRoute; focus: HTMLElement | null }>();
  const transceiverDirty = useRef(new Set<TransceiverRoute>());
  const [directoryFilter, setDirectoryFilter] = useState('');
  const [directoryState, setDirectoryState] = useState<WorkspaceStateFilter>('active');
  const [directoryVersion, setDirectoryVersion] = useState(0);
  const [directoryReadDeferred, setDirectoryReadDeferred] = useState(false);
  const [directoryDiscard, setDirectoryDiscard] = useState(0);
  const directoryDirty = useRef(false);
  const [workspaceRoots, setWorkspaceRoots] = useState<WorkspaceRoot[]>([]);
  const openedWorkspaces = useRef<WorkspaceRoot[]>([]);
  const workspaceRead = useRef<WorkspaceRead>({});
  const backgroundWorkspaceRead = useRef<AbortController | null>(null);
  const workspaceFocusCheck = useRef(false);
  const directoryEditor = useRef<{ id: string; revision: string } | null>(null);
  const directoryPermissions = useRef<((permissions: DirectoryPermissions) => void) | null>(null);
  const workspaceDrafts = useRef<Record<string, WorkspaceDraft>>({});
  const [, renderDrafts] = useState(0);
  const [workspaceNotice, setWorkspaceNotice] = useState<CheckedWorkspace['error']>();
  const applicationRoute = useRef<ApplicationRoute>('/start');
  const directoryClosing = useRef(false);
  const requestedWorkspace = useRef<WorkspaceRoute | null>(null);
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
  const workspaceCopy = workspaceMessages[locale];
  const libraryCopy = libraryMessages[locale];
  const transceiverCopy = transceiverMessages[locale];
  const library = useLibraryAuthority(authenticated ? identity.settings_context : undefined, invalidateSession);
  const workspaceOperation = useWorkspaceOperation(refreshAppliedWorkspace, workspaceDenied);

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    if (view !== 'checking') heading.current?.focus();
  }, [view, route, identity?.state === 'authenticated' ? identity.settings_context : undefined]);

  function applyIdentity(value: Identity, goToStart = false, checked: CheckedWorkspace | null = null) {
    const path = window.location.pathname;
    const pathCatalog = catalogForPath(path);
    const pathTransceiver = transceiverForPath(path);
    if (value.state !== 'authenticated' && pathCatalog) {
      requestedLibrary.current = { catalog: pathCatalog, search: window.location.search };
    }
    if (value.state !== 'authenticated' && pathTransceiver) {
      requestedTransceiver.current = { route: pathTransceiver, search: window.location.search };
    }
    if (value.state !== 'authenticated' && workspaceLocation(path)) requestedWorkspace.current = path as WorkspaceRoute;
    const permitted = value.state === 'authenticated' ? availableAdministration(value) : [];
    const requested = permitted.find((section) => administrationRoutes[section] === path);
    const context = value.state === 'authenticated' ? value.settings_context ?? null : null;
    const sameContext = context !== null && context === sessionContext.current;
    if (!sameContext) {
      clearWorkspaceContext();
      clearTransceiverContext();
      if (sessionContext.current || value.state !== 'authenticated') {
        forgetCatalogQueries();
        forgetTransceiverQuery();
      }
    }
    const recoverySection = !sameContext && value.state === 'authenticated' && hasPendingAdministration(value.login)
      ? permitted[0] : undefined;
    const recoverPolicy = value.state === 'authenticated' && value.can_manage_auth_policy &&
      pendingPolicyIntent(value.login) && value.settings_context !== sessionContext.current;
    const recoverWorkspace = !sameContext && value.state === 'authenticated' && hasPendingWorkspace(value.login);
    const recoverLibrary = value.state === 'authenticated' ? pathCatalog ?? requestedLibrary.current?.catalog ??
      (!sameContext ? pendingLibrary(value.login) : undefined) : undefined;
    const recoverTransceiver = value.state === 'authenticated' ? pathTransceiver ?? requestedTransceiver.current?.route ??
      (!sameContext && !pathCatalog ? pendingTransceiver(value.login) : undefined) : undefined;
    const destination: Route = value.state === 'anonymous' ? '/login'
      : value.state === 'password_change_required' ? '/password'
        : checked ? (checked.data ? checked.route : '/workspaces')
        : recoverPolicy ? '/settings'
        : requested ? administrationRoutes[requested]
        : recoverySection ? administrationRoutes[recoverySection]
        : recoverTransceiver ? recoverTransceiver
        : recoverLibrary ? catalogRoutes[recoverLibrary]
        : path === '/workspaces' || recoverWorkspace ? '/workspaces'
        : !goToStart && (path === '/password' || path === '/settings') ? path : '/start';
    const destinationCatalog = catalogForPath(destination);
    const savedLibraryLink = destinationCatalog && requestedLibrary.current?.catalog === destinationCatalog
      ? requestedLibrary.current.search : '';
    const savedTransceiverLink = requestedTransceiver.current?.route === destination ? requestedTransceiver.current.search : '';
    const url = checked?.error === 'unavailable' ? checked.route
      : destination + (path === destination ? '' : savedLibraryLink || savedTransceiverLink);
    if (path !== url) history.replaceState(null, '', url);
    lastPath.current = window.location.pathname;
    if (value.state === 'authenticated') {
      requestedWorkspace.current = null;
      requestedLibrary.current = null;
      requestedTransceiver.current = undefined;
      setWorkspaceNotice(checked?.error);
      if (checked?.data) {
        if (!checked.data.workspace.can_manage_access && context) forgetAccessOutcome(context, checked.id);
        revealWorkspace(checked.data, checked.surface);
      }
      else if (checked?.error === 'workspace_unavailable') {
        dropWorkspace(checked.id);
        directoryPermissions.current?.(new Map([[checked.id, null]]));
      }
      if (destination === '/start' || destination === '/settings' || destination === '/workspaces' ||
          destination === '/administration/users' || destination === '/administration/groups') {
        applicationRoute.current = destination;
      } else if (destinationCatalog) applicationRoute.current = catalogRoutes[destinationCatalog];
      else if (recoverTransceiver === destination) applicationRoute.current = recoverTransceiver;
    }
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
    workspaceOperation.activate(context, value.state === 'authenticated' ? value.login : undefined);
    const keepDirectory = sameContext && !directoryClosing.current;
    setDirectoryReadDeferred(false);
    directoryClosing.current = false;
    setDirectoryOpen((open) => destination === '/workspaces' || (keepDirectory && open));
    setLibraryOpen((open) => {
      const keep = sameContext ? open : [];
      return destinationCatalog && !keep.includes(destinationCatalog) ? [...keep, destinationCatalog] : keep;
    });
    closingSettings.current = false;
    setSettingsOpen((open) => destination === '/settings' || (keepSettingsOpen && open));
    setRoute(destination);
    setIdentity(value);
    setView(value.state);
    settings.activate(context);
  }

  function beginWorkspaceRead(id?: string) {
    const read: WorkspaceRead = { id };
    workspaceRead.current = read;
    return read;
  }

  function updateWorkspaces(update: (roots: WorkspaceRoot[]) => WorkspaceRoot[], { invalidateRead = true } = {}) {
    if (invalidateRead) beginWorkspaceRead();
    openedWorkspaces.current = update(openedWorkspaces.current);
    setWorkspaceRoots(openedWorkspaces.current);
  }

  function revealWorkspace(data: SystemMap, surface: WorkspaceSurface | null) {
    updateWorkspaces((roots) => {
      const current = roots.find((root) => root.data.workspace.id === data.workspace.id);
      const tabs = (current?.tabs ?? []).filter((tab) => tab !== 'access' || data.workspace.can_manage_access);
      const next = { data, surface, tabs: surface && !tabs.includes(surface) ? [...tabs, surface] : tabs };
      return current ? roots.map((root) => root === current ? next : root) : [...roots, next];
    });
  }

  function clearWorkspaceContext() {
    backgroundWorkspaceRead.current?.abort();
    workspaceFocusCheck.current = false;
    directoryEditor.current = null;
    const context = sessionContext.current;
    if (context) forgetSessionAccessOutcomes(context);
    updateWorkspaces(() => []);
    workspaceDrafts.current = {};
    directoryDirty.current = false;
    setDirectoryOpen(false);
    setDirectoryFilter('');
    setDirectoryState('active');
    setDirectoryDiscard((value) => value + 1);
    setWorkspaceNotice(undefined);
    setDirectoryReadDeferred(false);
    applicationRoute.current = '/start';
  }

  function dropWorkspace(id: string) {
    const context = sessionContext.current;
    if (context) forgetAccessOutcome(context, id);
    updateWorkspaces((roots) => roots.filter((root) => root.data.workspace.id !== id));
    delete workspaceDrafts.current[id];
    workspaceOperation.forgetRefresh(id);
  }

  function watchDirectoryEditor(workspace: Workspace) {
    const target = { id: workspace.id, revision: workspace.lifecycle_revision };
    directoryEditor.current = target;
    void refreshOpenWorkspaces();
    return () => {
      if (directoryEditor.current !== target) return;
      directoryEditor.current = null;
    };
  }

  function observeDirectoryPermissions(apply: (permissions: DirectoryPermissions) => void) {
    directoryPermissions.current = apply;
    return () => {
      if (directoryPermissions.current === apply) directoryPermissions.current = null;
    };
  }

  async function checkWorkspace(path: string, context?: string): Promise<CheckedWorkspace | null> {
    const location = workspaceLocation(path);
    if (!location || !context) return null;
    const { id, surface } = location;
    const route = workspacePath(id, surface);
    try {
      const data = await workspaceRequest<SystemMap>(context, '/' + id + '/system-map');
      if (!data.workspace.can_manage_access) {
        if (surface === 'access') {
          const current = openedWorkspaces.current.find((entry) => entry.data.workspace.id === id);
          const fallback = current?.tabs.filter((tab) => tab !== 'access').at(-1) ?? 'map';
          return { route: workspacePath(id, fallback), id, surface: fallback, data, error: 'accessUnavailable' };
        }
      }
      return { route, id, surface, data };
    } catch (error) {
      if (sessionDenied(error)) throw new ApiError((error as Error).message);
      return { route, id, surface, data: null, error: isWorkspaceUnavailable(error) ? 'workspace_unavailable' : 'unavailable' };
    }
  }

  function workspaceDenied(error: unknown, workspaceId?: string, refreshDirectory = true) {
    if (sessionDenied(error)) {
      invalidateSession();
      return true;
    }
    if (isWorkspaceUnavailable(error) && workspaceId) {
      dropWorkspace(workspaceId);
      if (refreshDirectory) {
        directoryPermissions.current?.(new Map([[workspaceId, null]]));
        setDirectoryVersion((version) => version + 1);
      }
      if (workspaceLocation(window.location.pathname)?.id === workspaceId) {
        history.replaceState(null, '', '/workspaces');
        lastPath.current = '/workspaces';
        applicationRoute.current = '/workspaces';
        setDirectoryOpen(true);
        setDirectoryReadDeferred(!refreshDirectory);
        setRoute('/workspaces');
      }
      setWorkspaceNotice('workspace_unavailable');
      return true;
    }
    if (error instanceof Error && error.message === 'workspace_create_denied') {
      setDirectoryVersion((version) => version + 1);
      return true;
    }
    if (error instanceof WorkspaceError && workspaceId &&
        (error.code === 'workspace_metadata_denied' || error.code === 'workspace_lifecycle_denied')) {
      directoryPermissions.current?.(new Map([[workspaceId, { can_edit_metadata: false, can_manage_access: false }]]));
      void refreshWorkspaceAuthority(workspaceId);
      setDirectoryVersion((version) => version + 1);
      return true;
    }
    return false;
  }

  function updateWorkspaceAuthority(workspace: Workspace, notifyDirectory = true) {
    const id = workspace.id;
    const root = openedWorkspaces.current.find((entry) => entry.data.workspace.id === id);
    if (notifyDirectory) {
      directoryPermissions.current?.(new Map([[id, workspacePermissions(workspace)]]));
      const editor = directoryEditor.current;
      if ((root && root.data.workspace.lifecycle_revision !== workspace.lifecycle_revision) ||
          (editor?.id === id && editor.revision !== workspace.lifecycle_revision)) {
        setDirectoryVersion((version) => version + 1);
      }
      if (editor?.id === id) editor.revision = workspace.lifecycle_revision;
    }
    if (!root) return;
    if (!workspace.can_manage_access && sessionContext.current) forgetAccessOutcome(sessionContext.current, id);
    const tabs = root.tabs.filter((tab) => tab !== 'access' || workspace.can_manage_access);
    const surface = root.surface === 'access' && !workspace.can_manage_access ? tabs.at(-1) ?? null : root.surface;
    updateWorkspaces((roots) => roots.map((entry) => entry === root
      ? { data: { ...root.data, workspace }, tabs, surface } : entry), { invalidateRead: false });
    const visible = workspaceLocation(window.location.pathname);
    if (visible?.id === id && visible.surface === 'access' && !workspace.can_manage_access) {
      const destination = workspacePath(id, surface);
      history.replaceState(null, '', destination);
      lastPath.current = destination;
      setRoute(destination);
      setWorkspaceNotice('accessUnavailable');
    }
  }

  async function refreshWorkspaceAuthority(id: string) {
    const context = sessionContext.current;
    if (!context) return;
    const read = beginWorkspaceRead(id);
    const isCurrent = () => sessionContext.current === context && workspaceRead.current === read &&
      read.batchResult === undefined;
    try {
      const workspace = await workspaceRequest<Workspace>(context, '/' + id);
      if (isCurrent()) updateWorkspaceAuthority(workspace);
    } catch (error) {
      if (isCurrent()) workspaceDenied(error, id);
    }
  }

  function accessDenied(error: unknown, id: string) {
    if (workspaceDenied(error, id)) return;
    const root = openedWorkspaces.current.find((entry) => entry.data.workspace.id === id);
    if (root) updateWorkspaceAuthority({ ...root.data.workspace, can_manage_access: false, can_edit_metadata: false });
    void refreshWorkspaceAuthority(id);
  }

  async function refreshOpenWorkspaces() {
    const context = sessionContext.current;
    if (!context || document.hidden || backgroundWorkspaceRead.current || busy.current) return;
    const editor = directoryEditor.current;
    const ids = [...new Set([...openedWorkspaces.current.map(({ data }) => data.workspace.id), ...(editor ? [editor.id] : [])])];
    if (!ids.length) return;
    const read = workspaceRead.current;
    const controller = new AbortController();
    backgroundWorkspaceRead.current = controller;
    try {
      const summaries = new Map<string, Workspace>();
      for (let offset = 0; offset < ids.length; offset += openWorkspacesBatchLimit) {
        const query = new URLSearchParams(ids.slice(offset, offset + openWorkspacesBatchLimit).map((id) => ['id', id]));
        const rows = await workspaceRequest<Workspace[]>(context, '/effective?' + query, undefined, controller.signal);
        for (const workspace of rows) summaries.set(workspace.id, workspace);
        if (controller.signal.aborted || sessionContext.current !== context || workspaceRead.current !== read ||
            directoryEditor.current !== editor) return;
      }
      // Remember the later read for this UUID even when only the directory editor is open.
      if (read.id && ids.includes(read.id)) read.batchResult = summaries.get(read.id) ?? null;
      directoryPermissions.current?.(new Map(ids.map((id) => {
        const summary = summaries.get(id);
        return [id, summary ? workspacePermissions(summary) : null];
      })));
      const editorSummary = editor && summaries.get(editor.id);
      let lifecycleChanged = Boolean(editorSummary && editor.revision !== editorSummary.lifecycle_revision);
      if (editorSummary) editor.revision = editorSummary.lifecycle_revision;
      const missing = ids.filter((id) => !summaries.has(id));
      for (const id of missing) workspaceDenied(new WorkspaceError('workspace_unavailable'), id, false);
      for (const { data: { workspace: previous } } of openedWorkspaces.current) {
        const current = summaries.get(previous.id);
        const lifecycleChangedHere = current?.lifecycle_revision !== previous.lifecycle_revision;
        if (current && (current.role !== previous.role || current.metadata_revision !== previous.metadata_revision ||
            lifecycleChangedHere ||
            current.can_manage_access !== previous.can_manage_access ||
            current.can_edit_metadata !== previous.can_edit_metadata)) {
          lifecycleChanged ||= lifecycleChangedHere;
          updateWorkspaceAuthority(current, false);
        }
      }
      if (lifecycleChanged) setDirectoryVersion((version) => version + 1);
    } catch (error) {
      if (!controller.signal.aborted && sessionContext.current === context && workspaceRead.current === read &&
          sessionDenied(error)) invalidateSession();
    } finally {
      if (backgroundWorkspaceRead.current === controller) backgroundWorkspaceRead.current = null;
    }
  }

  async function readWorkspaceMetadata(id: string, signal: AbortSignal) {
    const context = sessionContext.current;
    if (!context) return null;
    const read = beginWorkspaceRead(id);
    const isCurrent = () => !signal.aborted && sessionContext.current === context && workspaceRead.current === read;
    try {
      const workspace = await workspaceRequest<Workspace>(context, '/' + id, undefined, signal);
      if (!isCurrent()) return null;
      if (read.batchResult !== undefined) return read.batchResult;
      updateWorkspaceAuthority(workspace);
      setDirectoryVersion((version) => version + 1);
      return workspace;
    } catch (error) {
      if (!isCurrent()) return null;
      if (read.batchResult !== undefined) return read.batchResult;
      if (workspaceDenied(error, id)) return null;
      throw error;
    }
  }

  async function refreshAppliedWorkspace(receipt: AppliedWorkspace, context: string) {
    if (sessionContext.current !== context) return false;
    backgroundWorkspaceRead.current?.abort();
    const id = receipt.workspace_id;
    const read = beginWorkspaceRead(id);
    const refreshedByBatch = () => sessionContext.current === context &&
      receipt.action !== 'create' && read.batchResult !== undefined;
    try {
      const data = await workspaceRequest<SystemMap>(context, '/' + id + '/system-map');
      if (refreshedByBatch()) return true;
      if (sessionContext.current !== context || workspaceRead.current !== read) return false;
      if (receipt.action === 'create') {
        const destination = workspacePath(id, 'map');
        if (window.location.pathname !== destination) history.pushState(null, '', destination);
        lastPath.current = destination;
        setWorkspaceNotice(undefined);
        revealWorkspace(data, 'map');
        setRoute(destination);
      } else {
        updateWorkspaceAuthority(data.workspace);
      }
      setDirectoryVersion((version) => version + 1);
      return true;
    } catch (error) {
      if (refreshedByBatch()) return true;
      if (sessionContext.current === context && workspaceRead.current === read && workspaceDenied(error, id)) return null;
      return false;
    }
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
    clearWorkspaceContext();
    forgetCatalogQueries();
    forgetTransceiverQuery();
    clearTransceiverContext();
    setLibraryOpen([]);
    sessionContext.current = null;
    workspaceOperation.activate(null);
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
    beginWorkspaceRead();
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
      const path = window.location.pathname;
      const checked = resolved.state === 'authenticated'
        ? await checkWorkspace(path, resolved.settings_context) : null;
      if (window.location.pathname !== path) {
        historyChanged.current = true;
        return;
      }
      if (!authChanged.current) {
        setFailure(null);
        applyIdentity(resolved, false, checked);
      }
    } catch (error) {
      if (authChanged.current) return;
      if (error instanceof ApiError && ['no_session', 'access_denied'].includes(error.code)) {
        applyIdentity({ state: 'anonymous', login: null });
        setFailure(error.code as Failure);
      } else if (sessionContext.current && !(error instanceof ApiError)) {
        setWorkspaceNotice('unavailable');
      } else {
        clearProtectedContext();
        setView('unavailable');
      }
    } finally {
      busy.current = false;
      if (authChanged.current || historyChanged.current) {
        authChanged.current = false;
        historyChanged.current = false;
        void checkSession();
      } else {
        setRevalidating(false);
        if (workspaceFocusCheck.current) {
          workspaceFocusCheck.current = false;
          void refreshOpenWorkspaces();
        }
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
      if (!policyDraft.current && !directoryDirty.current && Object.keys(workspaceDrafts.current).length === 0 &&
          transceiverDirty.current.size === 0) return;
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

  useEffect(() => {
    if (!authenticated) return;
    function recheckWorkspaces() {
      if (document.hidden) return;
      if (busy.current) workspaceFocusCheck.current = true;
      else void refreshOpenWorkspaces();
    }
    const timer = window.setInterval(() => void refreshOpenWorkspaces(), workspaceAccessCheckIntervalMs);
    window.addEventListener('focus', recheckWorkspaces);
    document.addEventListener('visibilitychange', recheckWorkspaces);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', recheckWorkspaces);
      document.removeEventListener('visibilitychange', recheckWorkspaces);
      backgroundWorkspaceRead.current?.abort();
    };
  }, [authenticated, identity?.state === 'authenticated' ? identity.settings_context : undefined]);

  function navigate(destination: Route, replace = false, search?: URLSearchParams) {
    if (busy.current || workspaceOperation.running) return;
    const samePath = window.location.pathname === destination;
    const url = search ? destination + '?' + search : destination;
    if (samePath && (!search || window.location.search === '?' + search)) return;
    if (destination === '/password' && passwordOutcome === 'confirmed') recordPasswordOutcome(null);
    if (replace) history.replaceState(null, '', url);
    else history.pushState(null, '', url);
    lastPath.current = destination;
    if (samePath) window.dispatchEvent(new PopStateEvent('popstate'));
    else void checkSession();
  }

  useEffect(() => {
    if (!authenticated) return;
    if (library.authority.status === 'denied') {
      forgetCatalogQueries();
      forgetTransceiverQuery();
      clearTransceiverContext();
      setLibraryOpen([]);
      if (catalogForPath(applicationRoute.current)) applicationRoute.current = '/start';
      if (transceiverForPath(applicationRoute.current)) applicationRoute.current = '/start';
      if (catalogForPath(window.location.pathname)) history.replaceState(null, '', window.location.pathname);
      if (transceiverForPath(window.location.pathname)) history.replaceState(null, '', window.location.pathname);
    } else if (library.authority.status === 'ready') {
      const catalog = catalogForPath(route);
      if (catalog) {
        setLibraryOpen((open) => open.includes(catalog) ? open : [...open, catalog]);
        applicationRoute.current = catalogRoutes[catalog];
      }
      const current = transceiverForPath(route);
      if (current) {
        setTransceiverTabs((open) => {
          const next: TransceiverRoute[] = open.includes(transceiverRoute) ? open : [transceiverRoute, ...open];
          return next.includes(current) ? next : [...next, current];
        });
        applicationRoute.current = current;
      }
    }
  }, [library.authority.status, route, authenticated]);

  function clearTransceiverContext() {
    setTransceiverTabs([]);
    setTransceiverNames({});
    setCreatedTransceivers({});
    setCloseTransceiver(undefined);
    setRemovedTransceivers(new Set());
    setTransceiverLifecycle(undefined);
    transceiverDirty.current.clear();
  }

  function closeTransceiverTab(target: TransceiverRoute, confirmed = false) {
    if (busy.current) return;
    if (!confirmed && transceiverDirty.current.has(target)) {
      setCloseTransceiver({ route: target, focus: document.activeElement as HTMLElement | null });
      return;
    }
    setCloseTransceiver(undefined);
    setTransceiverTabs((open) => open.filter((item) => item !== target));
    const fallback = target !== transceiverRoute && transceiverTabs.includes(transceiverRoute) ? transceiverRoute : '/start';
    if (applicationRoute.current === target) applicationRoute.current = fallback;
    if (route === target) navigate(fallback, true);
  }

  function openTransceiver(id: string, name?: string, created?: { duplicate: boolean }, action?: LifecycleCommand['action']) {
    const target = transceiverPath(id);
    if (name) setTransceiverNames((names) => names[target] === name ? names : { ...names, [target]: name });
    if (created) setCreatedTransceivers((values) => ({ ...values, [target]: created }));
    setTransceiverLifecycle(action ? { id, action } : undefined);
    navigate(target);
  }

  function openTransceiverReference(id: string, reference: ConstructionReference) {
    setTransceiverLifecycle(undefined);
    navigate(transceiverPath(id), false, new URLSearchParams({
      [reference.kind === 'draft' ? 'draft' : 'revision']: reference.construction_id,
    }));
  }

  function dropTransceiver(id: string) {
    const target = transceiverPath(id);
    setRemovedTransceivers((previous) => new Set([...previous, id]));
    setTransceiverVersion((value) => value + 1);
    setTransceiverTabs((open) => open.filter((item) => item !== target));
    setTransceiverNames(({ [target]: _removed, ...others }) => others);
    setCreatedTransceivers(({ [target]: _removed, ...others }) => others);
    setTransceiverLifecycle((previous) => previous?.id === id ? undefined : previous);
    setCloseTransceiver((previous) => previous?.route === target ? undefined : previous);
    transceiverDirty.current.delete(target);
    if (applicationRoute.current === target) applicationRoute.current = transceiverRoute;
    if (window.location.pathname === target) {
      history.replaceState(null, '', transceiverRoute);
      lastPath.current = transceiverRoute;
      if (busy.current) historyChanged.current = true;
      else void checkSession();
    }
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

  function closeDirectory() {
    if (busy.current || (directoryDirty.current && !window.confirm(workspaceCopy.discardPrompt))) return;
    directoryDirty.current = false;
    setDirectoryDiscard((value) => value + 1);
    setDirectoryFilter('');
    if (route === '/workspaces') {
      directoryClosing.current = true;
      navigate('/start');
    } else {
      setDirectoryOpen(false);
      heading.current?.focus();
    }
  }

  function closeWorkspace(root: WorkspaceRoot, surface?: WorkspaceSurface) {
    if (busy.current || workspaceOperation.running) return;
    const id = root.data.workspace.id;
    if ((!surface || surface === 'properties') && workspaceDrafts.current[id]) {
      if (!window.confirm(workspaceCopy.discardPrompt)) return;
      changeWorkspaceDraft(id, undefined);
    }
    const active = workspaceLocation(route);
    if (!surface) {
      updateWorkspaces((roots) => roots.filter((candidate) => candidate !== root));
      if (active?.id === id) navigate(applicationRoute.current);
      return;
    }
    const tabs = root.tabs.filter((entry) => entry !== surface);
    const next = root.surface === surface ? tabs.at(-1) ?? null : root.surface;
    updateWorkspaces((roots) => roots.map((candidate) => candidate === root ? { ...candidate, tabs, surface: next } : candidate));
    if (active?.id === id && active.surface === surface) navigate(workspacePath(id, next));
  }

  function changeWorkspaceDraft(id: string, draft: WorkspaceDraft | undefined) {
    if (draft) workspaceDrafts.current[id] = draft;
    else delete workspaceDrafts.current[id];
    renderDrafts((value) => value + 1);
  }

  function openWorkspace(id: string) {
    const root = openedWorkspaces.current.find((entry) => entry.data.workspace.id === id);
    navigate(workspacePath(id, root ? root.surface : 'map'));
  }

  async function mutate(action: Action, payload?: Record<string, string>) {
    if (busy.current || (action === 'logout' && (
      !allowDiscardPolicyDraft() || ((directoryDirty.current || Object.keys(workspaceDrafts.current).length > 0) &&
        !window.confirm(workspaceCopy.discardPrompt))
    ))) return;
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
        requestedWorkspace.current = null;
        history.replaceState(null, '', '/login');
        applyIdentity({ state: 'anonymous', login: null });
      } else if (result.state === 'authenticated') {
        const protectedIdentity = await request('protected', 'GET');
        if (!protectedIdentity) throw new Error();
        const checked = protectedIdentity.state === 'authenticated' && requestedWorkspace.current
          ? await checkWorkspace(requestedWorkspace.current, protectedIdentity.settings_context) : null;
        if (!authChanged.current) applyIdentity(protectedIdentity, true, checked);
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
  const atDirectory = authenticated && route === '/workspaces';
  const activeCatalog = authenticated ? catalogForPath(route) : undefined;
  const activeTransceiver = authenticated ? transceiverForPath(route) : undefined;
  const transceiverAccess = authenticated && library.role && identity.settings_context ? {
    role: library.role, context: identity.settings_context, login: identity.login,
    onSessionChanged: invalidateSession, onDenied: library.recheck,
  } : undefined;
  const workspacePage = authenticated ? workspaceLocation(route) : null;
  const activeWorkspace = workspacePage
    ? workspaceRoots.find((root) => root.data.workspace.id === workspacePage.id) : undefined;
  const activeWorkspaceDraft = workspacePage ? workspaceDrafts.current[workspacePage.id] : undefined;
  const activeWorkspaceTab = workspacePage?.surface;
  const workspaceSurface = (surface: WorkspaceSurface) => `workspace-${workspacePage?.id}-${surface}`;
  const administration = authenticated ? availableAdministration(identity) : [];
  const adminSection = administration.find((section) => route === administrationRoutes[section]);
  const localControls = view === 'anonymous' || restricted || view === 'unavailable';
  const authBusy = pending !== null || revalidating;
  const navigationBusy = authBusy || workspaceOperation.running;
  const titles = {
    checking: copy.checking, anonymous: copy.signIn, password_change_required: copy.change,
    authenticated: activeWorkspace ? (activeWorkspaceTab ? workspaceCopy[activeWorkspaceTab] : activeWorkspace.data.workspace.name)
      : atDirectory ? workspaceCopy.networks
      : activeCatalog ? catalogMessages[locale][activeCatalog].title
      : activeTransceiver ? activeTransceiver === transceiverRoute ? transceiverCopy.title
        : transceiverNames[activeTransceiver] ?? transceiverCopy.editor
      : start || workspacePage ? copy.start : atSettings ? copy.settings : adminSection ? administrationCopy[adminSection] : copy.change,
    unavailable: copy.unavailable,
  };
  const appTabs: WorkTab[] = [
    ...(settingsOpen ? [{ id: settingsTabId, panel: settingsPanelId, label: copy.settings,
      closeLabel: copy.closeSettings, active: atSettings, open: () => navigate('/settings'), close: closeSettings }] : []),
    ...(directoryOpen ? [{ id: 'networks-tab', panel: 'networks-panel', label: workspaceCopy.networks,
      closeLabel: workspaceCopy.close(workspaceCopy.networks), active: atDirectory,
      open: () => navigate('/workspaces'), close: closeDirectory }] : []),
    ...(library.role ? libraryOpen.map((catalog) => ({
      id: catalog + '-tab', panel: catalog + '-panel', label: catalogMessages[locale][catalog].title,
      closeLabel: catalogMessages[locale][catalog].close, active: activeCatalog === catalog,
      open: () => navigate(catalogRoutes[catalog]), close: () => {
        setLibraryOpen((open) => open.filter((item) => item !== catalog));
        if (applicationRoute.current === catalogRoutes[catalog]) applicationRoute.current = '/start';
        if (activeCatalog === catalog) navigate('/start', true);
      },
    })) : []),
    ...(transceiverAccess ? transceiverTabs.map((target) => {
      const id = target === transceiverRoute ? '' : target.slice(transceiverRoute.length + 1);
      const label = id ? transceiverNames[target] ?? transceiverCopy.editor : transceiverCopy.title;
      return {
        id: 'transceiver-tab-' + id, panel: 'transceiver-panel-' + id, label,
        workspaceId: id || undefined,
        closeLabel: workspaceCopy.close(label),
        active: activeTransceiver === target, open: () => navigate(target), close: () => closeTransceiverTab(target),
      };
    }) : []),
    ...administrationOpen.map((section) => ({
      id: `administration-${section}-tab`, panel: `administration-${section}-panel`, label: administrationCopy[section],
      closeLabel: section === 'users' ? administrationCopy.closeUsers : administrationCopy.closeGroups,
      active: adminSection === section, open: () => navigate(administrationRoutes[section]),
      close: () => closeAdministration(section),
    })),
  ];
  const tabs: WorkTab[] = activeWorkspace ? activeWorkspace.tabs.map((surface) => ({
    id: workspaceSurface(surface) + '-tab', panel: workspaceSurface(surface) + '-panel',
    label: workspaceCopy[surface], closeLabel: workspaceCopy.close(workspaceCopy[surface]),
    active: activeWorkspaceTab === surface, close: () => closeWorkspace(activeWorkspace, surface),
    open: () => navigate(workspacePath(activeWorkspace.data.workspace.id, surface)),
  })) : appTabs;
  const applicationTabId = 'application-root-tab';
  const activeRootId = activeWorkspace ? `workspace-root-${activeWorkspace.data.workspace.id}` : applicationTabId;
  const identifiers = workspaceIdentifiers(workspaceRoots.map((root) => root.data.workspace));
  const roots: WorkTab[] = [
    { id: applicationTabId, panel: 'workbench-context', label: workspaceCopy.application, active: !workspacePage,
      open: () => { if (workspacePage) navigate(applicationRoute.current); } },
    ...workspaceRoots.map((root) => {
      const { id, name } = root.data.workspace;
      const identifier = identifiers.get(id);
      return {
        id: `workspace-root-${id}`, panel: 'workbench-context', label: name, workspaceId: id, identifier,
        closeLabel: workspaceCopy.close(identifier ? `${name} [${identifier}]` : name), active: root === activeWorkspace,
        open: () => openWorkspace(id), close: () => closeWorkspace(root),
      };
    }),
  ];

  return (
    <AppShell copy={copy} locale={locale} theme={theme} preferencesDisabled={!localControls}
      setLocale={(value) => { setBrowserLocale(value); savePreference('netmap.locale', value); }}
      setTheme={(value) => { setBrowserTheme(value); savePreference('netmap.theme', value); }}
      account={authenticated ? {
        login: identity.login, busy: navigationBusy, atStart: start, tabs,
        networks: { label: workspaceCopy.networks, open: () => navigate('/workspaces') },
        catalogs: library.role ? { menu: libraryCopy.menu, items: catalogs.map((catalog) => ({
          label: catalogMessages[locale][catalog].title, open: () => navigate(catalogRoutes[catalog]),
        })) } : undefined,
        libraries: library.role ? { menu: transceiverCopy.menu, category: transceiverCopy.title, open: () => navigate(transceiverRoute) } : undefined,
        administration: administration.map((section) => ({
          label: administrationCopy[section], open: () => navigate(administrationRoutes[section]),
        })),
        settings: () => navigate('/settings'),
        start: () => navigate('/start'), change: () => navigate('/password'), logout: () => void mutate('logout'),
      } : undefined}>
      <main className={authenticated ? 'workspace-area' : 'access-area'}>
        {authenticated && <WorkTabs tabs={roots} name={workspaceCopy.contexts} busy={navigationBusy} roots />}
        <div id={authenticated ? 'workbench-context' : undefined} className={authenticated ? 'workbench-context' : 'access-content'}
          role={authenticated ? 'tabpanel' : undefined} aria-labelledby={authenticated ? activeRootId : undefined}>
        {activeWorkspace && <nav className="workspace-commands" aria-label={workspaceCopy.commands}>
          <button type="button" className="command" aria-disabled={navigationBusy || undefined}
            onClick={() => navigate(workspacePath(activeWorkspace.data.workspace.id, 'map'))}>{workspaceCopy.map}</button>
          <button type="button" className="command" aria-disabled={navigationBusy || undefined}
            onClick={() => navigate(workspacePath(activeWorkspace.data.workspace.id, 'properties'))}>{workspaceCopy.properties}</button>
          {activeWorkspace.data.workspace.can_manage_access && <button type="button" className="command"
            aria-disabled={navigationBusy || undefined}
            onClick={() => navigate(workspacePath(activeWorkspace.data.workspace.id, 'access'))}>{workspaceCopy.access}</button>}
          <span className="workspace-role"><span>{workspaceCopy.role} · {workspaceCopy[activeWorkspace.data.workspace.role]}</span>
            {' · '}<WorkspaceStatus copy={workspaceCopy} active={activeWorkspace.data.workspace.active} /></span>
        </nav>}
        {authenticated && <WorkTabs tabs={tabs} name={copy.windows} busy={navigationBusy} />}
        {authenticated && !atSettings && <div className="settings-feedback"><SettingsFeedback settings={settings} copy={copy} /></div>}
        <section key={authenticated ? identity.settings_context : view}
          className={start ? 'start-center' : atSettings || adminSection || activeCatalog || activeTransceiver || atDirectory || workspacePage ? 'settings-page' : 'panel'}
          aria-labelledby="page-title">
          <h1 id="page-title" className={start || atSettings || adminSection || activeCatalog || activeTransceiver || atDirectory || workspacePage ? 'sr-only' : undefined}
            tabIndex={-1} ref={heading}>
            {titles[view]}
          </h1>
          {authenticated && (atDirectory || workspacePage) &&
            !(activeWorkspaceTab === 'properties' && workspaceOperation.feedback === 'revision_conflict' &&
              activeWorkspaceDraft?.conflicted) &&
            <WorkspaceOperationNotice operation={workspaceOperation} copy={workspaceCopy} />}
          {authenticated && workspaceNotice && (atDirectory || workspacePage) &&
            <div className="workspace-notice notice error" role="status">{workspaceCopy[workspaceNotice]}
              {workspaceNotice === 'unavailable' && <button type="button" disabled={authBusy}
                onClick={() => void checkSession()}>{workspaceCopy.retry}</button>}
              <button type="button" onClick={() => {
                if (workspaceNotice === 'unavailable') {
                  history.replaceState(null, '', '/workspaces');
                  lastPath.current = '/workspaces';
                }
                setWorkspaceNotice(undefined);
              }}>{workspaceCopy.dismiss}</button>
            </div>}
          {activeWorkspace && activeWorkspace.tabs.map((surface) => <div key={surface}
            className={surface === 'map' ? 'workspace-map' : undefined}
            id={workspaceSurface(surface) + '-panel'} role="tabpanel" aria-labelledby={workspaceSurface(surface) + '-tab'}
            hidden={activeWorkspaceTab !== surface}>
            {surface === 'map' && <p>{workspaceCopy.emptyMap}</p>}
            {surface === 'access' && activeWorkspaceTab === surface && activeWorkspace.data.workspace.can_manage_access &&
              authenticated && identity.settings_context && <WorkspaceAccessSurface
                key={activeWorkspace.data.workspace.id} context={identity.settings_context}
                workspaceId={activeWorkspace.data.workspace.id} copy={workspaceCopy}
                onDenied={(error) => accessDenied(error, activeWorkspace.data.workspace.id)}
                onChanged={() => void refreshWorkspaceAuthority(activeWorkspace.data.workspace.id)} />}
            {surface === 'properties' && activeWorkspaceTab === surface && <WorkspaceProperties
              key={activeWorkspace.data.workspace.id}
              copy={workspaceCopy} workspace={activeWorkspace.data.workspace}
              operation={workspaceOperation}
              draft={activeWorkspaceDraft}
              readMetadata={readWorkspaceMetadata}
              change={(draft) => {
                if (draft?.reviewed && !draft.conflicted) workspaceOperation.dismiss();
                changeWorkspaceDraft(activeWorkspace.data.workspace.id, draft);
              }}
              disabled={navigationBusy || !!workspaceOperation.id || !!workspaceOperation.refresh}
              submit={(draft) => {
                const id = activeWorkspace.data.workspace.id;
                void workspaceOperation.submit({
                  action: 'edit', workspace_id: id, expected_revision: draft.revision,
                  metadata: { name: draft.name, description: draft.description },
                }, () => {
                  if (workspaceDrafts.current[id] === draft) changeWorkspaceDraft(id, undefined);
                }, () => {
                  if (workspaceDrafts.current[id] === draft) changeWorkspaceDraft(id, { ...draft, conflicted: true });
                });
              }} />}
          </div>)}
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
          {authenticated && directoryOpen && identity.settings_context && <div id="networks-panel" role="tabpanel"
            aria-labelledby="networks-tab" hidden={!atDirectory}>
            <WorkspaceDirectory visible={atDirectory} context={identity.settings_context} copy={workspaceCopy}
              filter={directoryFilter} setFilter={(value) => {
                setDirectoryReadDeferred(false);
                setDirectoryFilter(value);
              }} state={directoryState} setState={(value) => {
                setDirectoryReadDeferred(false);
                setDirectoryState(value);
              }} version={directoryVersion} busy={authBusy}
              operation={workspaceOperation} open={openWorkspace} onDenied={workspaceDenied}
              onDraftChange={(dirty) => { directoryDirty.current = dirty; }} discardVersion={directoryDiscard}
              readMetadata={readWorkspaceMetadata} watchEditor={watchDirectoryEditor}
              observePermissions={observeDirectoryPermissions} deferRead={directoryReadDeferred}
              readDirectory={() => setDirectoryReadDeferred(false)} />
          </div>}
          {authenticated && library.role && identity.settings_context && libraryOpen.map((catalog) => <div
            key={catalog} id={catalog + '-panel'} role="tabpanel" aria-labelledby={catalog + '-tab'} hidden={activeCatalog !== catalog}>
            <LibrarySurface catalog={catalog} context={identity.settings_context!} login={identity.login} role={library.role!}
              locale={locale} visible={activeCatalog === catalog} onSessionChanged={invalidateSession} onDenied={library.recheck}
              openTransceiverReference={openTransceiverReference} openTransceiver={openTransceiver} />
          </div>)}
          {transceiverAccess && transceiverTabs.map((target) => {
            const id = target === transceiverRoute ? '' : target.slice(transceiverRoute.length + 1);
            const visible = activeTransceiver === target;
            const onChanged = () => setTransceiverVersion((value) => value + 1);
            return <div key={target} id={'transceiver-panel-' + id} role="tabpanel"
              aria-labelledby={'transceiver-tab-' + id} hidden={!visible}>
              {id ? <TransceiverEditor id={id} access={transceiverAccess} visible={visible} locale={locale}
                created={createdTransceivers[target]} onChanged={onChanged} onDeleted={dropTransceiver}
                lifecycleRequest={transceiverLifecycle?.id === id ? transceiverLifecycle : undefined}
                onDirty={(dirty) => { if (dirty) transceiverDirty.current.add(target); else transceiverDirty.current.delete(target); }}
                onTitle={(name) => setTransceiverNames((names) => names[target] === name ? names : { ...names, [target]: name })}
                openCatalog={(kind, definition) => navigate(catalogRoutes[kind], false,
                  definition ? new URLSearchParams({ id: definition }) : undefined)}
                back={() => navigate(transceiverRoute)} />
                : <TransceiverLibrary access={transceiverAccess} visible={visible} locale={locale} version={transceiverVersion}
                  removed={removedTransceivers} open={openTransceiver} onChanged={onChanged} />}
            </div>;
          })}
          {closeTransceiver && <TransceiverConfirm title={transceiverCopy.closeInput} description={transceiverCopy.draftKept}
            cancel={libraryCopy.cancel} confirm={transceiverCopy.discardInput}
            close={() => setCloseTransceiver(undefined)} apply={() => closeTransceiverTab(closeTransceiver.route, true)}
            restoreFocus={() => requestAnimationFrame(() => {
              if (closeTransceiver.focus?.isConnected) closeTransceiver.focus.focus();
            })} />}
          {(activeCatalog || activeTransceiver) && library.authority.status === 'loading' && <p role="status">{libraryCopy.authorityLoading}</p>}
          {(activeCatalog || activeTransceiver) && library.authority.status === 'denied' && <p role="status">{libraryCopy.authorityDenied}</p>}
          {(activeCatalog || activeTransceiver) && library.authority.status === 'unavailable' && <div className="workspace-notice notice error">
            <p role="alert">{libraryCopy.authorityUnavailable}</p>
            <button type="button" onClick={library.retry}>{libraryCopy.authorityRetry}</button>
          </div>}
          {start && failure && <p className="notice error" role="alert">{copy[failure]}</p>}
          {view === 'unavailable' && (
            <div className="flow">
              <p className="notice error" role="alert">{copy.offline}</p>
              <button type="button" onClick={() => void checkSession()}>{copy.retry}</button>
            </div>
          )}
        </section>
        </div>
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
