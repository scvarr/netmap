import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { administrationMessages, type AdministrationCopy } from './administration-i18n';
import type { Locale } from './i18n';
import { ownsTrackedIntent, readTrackedIntent, removeTrackedIntent, storeTrackedIntent } from './operation-receipt';

export type AdministrationSection = 'users' | 'groups';
type Permission = 'app.users.manage' | 'app.groups.manage' | 'app.membership.manage' | 'app.assignments.manage';
type User = { id: string; login: string; enabled: boolean; protected: boolean; must_change_password: boolean };
type Group = { id: string; name: string; personal: boolean; protected: boolean; administrative: boolean;
  members: string[]; app_access: boolean; workspace_create: boolean };
type Snapshot = { permissions: Permission[]; users: User[]; groups: Group[] };
type Outcome = 'applied' | 'unknown' | 'intent_conflict' | 'protected_target' | 'missing_target' | 'library_delegation_denied'
  | 'invalid_login' | 'duplicate_login' | 'invalid_group_name' | 'duplicate_group_name' | 'password_policy'
  | 'invalid_request';
type Change =
  | { action: 'create_user'; login: string; initial_password: string; grant_app_access: boolean }
  | { action: 'create_group'; name: string }
  | { action: 'set_user_enabled'; user_id: string; enabled: boolean }
  | { action: 'set_membership'; group_id: string; user_id: string; member: boolean }
  | { action: 'set_app_access' | 'set_workspace_create'; group_id: string; granted: boolean };
type Editor =
  | { action: 'create_user' }
  | { action: 'create_group' }
  | { action: 'set_user_enabled'; user: User }
  | { action: 'set_membership'; group: Group }
  | { action: 'set_app_access' | 'set_workspace_create'; group: Group };
type Feedback = Outcome | 'unavailable' | 'appliedRefreshFailed';

class AdministrationError extends Error {
  constructor(readonly code: string) { super(code); }
}

async function request<T>(context: string, suffix = '', body?: Change & { operation_id: string; confirmed: true }) {
  const response = await fetch('/api/auth/administration' + suffix, {
    method: body ? 'POST' : 'GET',
    cache: 'no-store',
    signal: AbortSignal.timeout(6000),
    headers: {
      'X-NetMap-Settings-Context': context,
      ...(body && { 'Content-Type': 'application/json', 'X-NetMap-CSRF': '1' }),
    },
    body: body && JSON.stringify(body),
  });
  if (!response.ok) throw new AdministrationError((await response.json()).code);
  return await response.json() as T;
}

export function hasPendingAdministration(login: string) {
  return readTrackedIntent('netmap.administration.operation.' + login) !== null;
}

export function Administration({ section, login, context, locale, filter, setFilter, readOnly, onSessionChanged }: {
  section: AdministrationSection; login: string; context: string; locale: Locale;
  filter: string; setFilter: (filter: string) => void; readOnly: boolean; onSessionChanged: () => void;
}) {
  const copy = administrationMessages[locale];
  const storageKey = 'netmap.administration.operation.' + login;
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [operation, setOperation] = useState<string | null>(() => readTrackedIntent(storageKey));
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [loading, setLoading] = useState(true);
  const active = useRef(false);
  const trackedOperation = useRef(operation);
  const inFlight = useRef(false);
  const restoreFocus = useRef<HTMLElement | null>(null);
  const search = useRef<HTMLInputElement>(null);

  function denied(error: unknown) {
    if (!(error instanceof AdministrationError) || ![
      'no_session', 'access_denied', 'password_change_required', 'session_changed', 'administration_denied',
    ].includes(error.code)) return false;
    if (active.current) {
      setSnapshot(null);
      setEditor(null);
      onSessionChanged();
    }
    return true;
  }

  async function refresh(applied = false) {
    try {
      const current = await request<Snapshot>(context);
      if (active.current) {
        setSnapshot(current);
        setFeedback((previous) => previous === 'appliedRefreshFailed' ? 'applied'
          : previous === 'unavailable' ? null : previous);
      }
    } catch (error) {
      if (!denied(error) && active.current) {
        setSnapshot(null);
        setFeedback((previous) => previous === 'unknown' ? previous : applied ? 'appliedRefreshFailed' : 'unavailable');
      }
    }
  }

  async function reconcile() {
    if (!active.current || inFlight.current) return;
    const id = trackedOperation.current;
    inFlight.current = true;
    setLoading(true);
    try {
      let applied = feedback === 'applied' || feedback === 'appliedRefreshFailed';
      if (id) {
        const { status } = await request<{ status: Outcome }>(context, '/operations/' + id);
        if (!recordOutcome(id, status)) return;
        applied = status === 'applied';
      }
      await refresh(applied);
    } catch (error) {
      if ((!id || ownsIntent(id)) && !denied(error) && active.current) setFeedback('unknown');
    } finally {
      inFlight.current = false;
      if (active.current) setLoading(false);
    }
  }

  // The Workbench remounts this view when its session context or active tab changes.
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  useEffect(() => { void reconcile(); }, []);

  useEffect(() => {
    function onFocus() {
      if (!document.hidden && !editor) void reconcile();
    }
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [editor, feedback]);

  function ownsIntent(id: string) {
    return active.current && ownsTrackedIntent(storageKey, trackedOperation.current, id);
  }

  function forgetIntent(id: string) {
    removeTrackedIntent(storageKey, id);
    trackedOperation.current = null;
    setOperation(null);
  }

  function recordOutcome(id: string, status: Outcome) {
    if (!ownsIntent(id)) return false;
    if (status !== 'unknown') forgetIntent(id);
    setFeedback(status);
    return true;
  }

  async function submit(change: Change) {
    if (!active.current || inFlight.current || trackedOperation.current || readOnly) return;
    inFlight.current = true;
    const id = crypto.randomUUID();
    storeTrackedIntent(storageKey, id);
    trackedOperation.current = id;
    setOperation(id);
    setLoading(true);
    setFeedback(null);
    setEditor(null);
    try {
      const { status } = await request<{ status: Outcome }>(context, '', {
        ...change, operation_id: id, confirmed: true,
      });
      if (recordOutcome(id, status)) await refresh(status === 'applied');
    } catch (error) {
      if (!ownsIntent(id)) return;
      if (error instanceof AdministrationError &&
          (error.code === 'invalid_request' || error.code === 'library_delegation_denied')) {
        recordOutcome(id, error.code);
      } else if (!denied(error)) {
        // The server may have committed even if the request failed locally.
        try {
          const { status } = await request<{ status: Outcome }>(context, '/operations/' + id);
          if (recordOutcome(id, status)) await refresh(status === 'applied');
        } catch (readError) {
          if (ownsIntent(id) && !denied(readError)) recordOutcome(id, 'unknown');
        }
      }
    } finally {
      inFlight.current = false;
      if (active.current) setLoading(false);
    }
  }

  function openEditor(next: Editor, trigger: HTMLElement) {
    restoreFocus.current = trigger;
    setEditor(next);
  }

  const allowed = (permission: Permission) => snapshot?.permissions.includes(permission);
  const blocked = loading || readOnly || operation !== null;
  const searchTerm = filter.trim().toLocaleLowerCase(locale);
  const matches = (value: string) => value.toLocaleLowerCase(locale).includes(searchTerm);
  const users = snapshot?.users.filter((user) => matches(user.login)) ?? [];
  const groups = snapshot?.groups.filter((group) => matches(group.name)) ?? [];
  const sectionName = copy[section];

  return <div className="administration" aria-busy={loading}>
    <div className="administration-toolbar">
      <input ref={search} type="search" aria-label={section === 'users' ? copy.searchUsers : copy.searchGroups}
        placeholder={section === 'users' ? copy.searchUsers : copy.searchGroups} value={filter}
        onChange={(event) => setFilter(event.target.value)} />
      {section === 'users' && allowed('app.users.manage') && <button className="primary" type="button" disabled={blocked}
        onClick={(event) => openEditor({ action: 'create_user' }, event.currentTarget)}>{copy.createUser}</button>}
      {section === 'groups' && allowed('app.groups.manage') && <button className="primary" type="button" disabled={blocked}
        onClick={(event) => openEditor({ action: 'create_group' }, event.currentTarget)}>{copy.createGroup}</button>}
    </div>
    {snapshot && <div className="compact-table-scroll" role="region" aria-label={sectionName} tabIndex={0}>
      {section === 'users' ? <table className="compact-table">
        <caption className="sr-only">{copy.users}</caption>
        <thead><tr><th scope="col">{copy.login}</th><th scope="col">{copy.status}</th>
          <th scope="col">{copy.actions}</th></tr></thead>
        <tbody>
          {users.map((user) => <tr key={user.id}>
            <th scope="row"><span className="compact-table-text">{user.login}</span></th>
            <td>{user.enabled ? copy.enabled : copy.disabled}
              {user.must_change_password && <small>{copy.changeRequired}</small>}
              {user.protected && <small>{copy.protected}</small>}</td>
            <td>{!user.protected && user.login !== login && allowed('app.users.manage') &&
              <button type="button" disabled={blocked}
                onClick={(event) => openEditor({ action: 'set_user_enabled', user }, event.currentTarget)}>
                {user.enabled ? copy.disable : copy.enable}
              </button>}</td>
          </tr>)}
        </tbody>
      </table> : <table className="compact-table">
        <caption className="sr-only">{copy.groups}</caption>
        <thead><tr><th scope="col">{copy.name}</th><th scope="col">{copy.type}</th>
          <th scope="col">{copy.members}</th><th scope="col">{copy.access}</th>
          <th scope="col">{copy.workspaceCreate}</th><th scope="col">{copy.actions}</th></tr></thead>
        <tbody>
          {groups.map((group) => <tr key={group.id}>
            <th scope="row"><span className="compact-table-text">{group.name}</span></th>
            <td>{group.personal ? copy.personal : copy.ordinary}
              {group.administrative && <small>{copy.administrative}</small>}</td>
            <td>{group.members.length}</td><td>{group.app_access ? copy.signInAllowed : copy.signInForbidden}</td>
            <td>{group.workspace_create ? copy.granted : copy.revoked}</td>
            <td><div className="compact-table-actions">
              {!group.protected && !group.administrative && <>
                {!group.personal && allowed('app.membership.manage') && <button type="button" disabled={blocked}
                  onClick={(event) => openEditor({ action: 'set_membership', group }, event.currentTarget)}>
                  {copy.membership}
                </button>}
                {allowed('app.assignments.manage') && <button type="button" disabled={blocked}
                  onClick={(event) => openEditor({ action: 'set_app_access', group }, event.currentTarget)}>
                  {group.app_access ? copy.revoke : copy.grant}
                </button>}
                {allowed('app.assignments.manage') && <button type="button" disabled={blocked}
                  onClick={(event) => openEditor({ action: 'set_workspace_create', group }, event.currentTarget)}>
                  {group.workspace_create ? copy.revokeWorkspace : copy.grantWorkspace}
                </button>}
              </>}
            </div></td>
          </tr>)}
        </tbody>
      </table>}
    </div>}
    {snapshot && !(section === 'users' ? users.length : groups.length) && <p role="status">{copy.empty}</p>}
    {loading && <p role="status">{operation ? copy.saving : copy.loading}</p>}
    {feedback && <div className="notice administration-notice" role="status">
      <span>{copy[feedback]}</span>
      {(operation || !snapshot) && <button type="button" disabled={loading}
        onClick={() => void reconcile()}>{copy.retry}</button>}
      {operation && feedback === 'unknown' && <button type="button" disabled={loading} onClick={() => {
        if (ownsIntent(operation)) {
          forgetIntent(operation);
          setFeedback(null);
        }
      }}>{copy.dismiss}</button>}
    </div>}
    {editor && snapshot && <AdministrationDialog editor={editor} users={snapshot.users} copy={copy}
      canGrantAccess={snapshot.permissions.includes('app.assignments.manage')}
      close={() => setEditor(null)} submit={(change) => void submit(change)}
      restoreFocus={() => {
        const previous = restoreFocus.current;
        if (previous?.isConnected && !previous.matches(':disabled')) previous.focus();
        else search.current?.focus();
      }} />}
  </div>;
}

function AdministrationDialog({ editor, users, copy, canGrantAccess, close, submit, restoreFocus }: {
  editor: Editor; users: User[]; copy: AdministrationCopy; canGrantAccess: boolean; close: () => void;
  submit: (change: Change) => void; restoreFocus: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [adding, setAdding] = useState(true);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => { element.close(); restoreFocus(); };
  }, []);

  const title = editor.action === 'create_user' ? copy.createUser
    : editor.action === 'create_group' ? copy.createGroup
    : editor.action === 'set_user_enabled' ? (editor.user.enabled ? copy.disable : copy.enable)
    : editor.action === 'set_membership' ? copy.membership
    : editor.action === 'set_app_access' ? (editor.group.app_access ? copy.revoke : copy.grant)
    : 'group' in editor && editor.group.workspace_create ? copy.revokeWorkspace : copy.grantWorkspace;
  const subject = 'user' in editor ? editor.user.login : 'group' in editor ? editor.group.name : null;
  const note = editor.action === 'create_user' ? copy.userNote
    : editor.action === 'set_user_enabled' ? (editor.user.enabled ? copy.disableNote : copy.enableNote)
    : editor.action === 'set_app_access' ? (editor.group.app_access ? copy.revokeNote : copy.grantNote) : null;

  function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const value = (name: string) => String(data.get(name) ?? '');
    switch (editor.action) {
      case 'create_user':
        submit({ action: editor.action, login: value('login'), initial_password: value('password'),
          grant_app_access: data.has('grant_app_access') });
        break;
      case 'create_group': submit({ action: editor.action, name: value('name') }); break;
      case 'set_user_enabled': submit({ action: editor.action, user_id: editor.user.id, enabled: !editor.user.enabled }); break;
      case 'set_membership':
        submit({ action: editor.action, group_id: editor.group.id, user_id: value('member'), member: adding });
        break;
      case 'set_app_access':
        submit({ action: editor.action, group_id: editor.group.id, granted: !editor.group.app_access });
        break;
      case 'set_workspace_create':
        submit({ action: editor.action, group_id: editor.group.id, granted: !editor.group.workspace_create });
        break;
    }
  }

  return <dialog ref={dialog} className="administration-dialog" aria-labelledby="administration-dialog-title"
    onCancel={(event) => { event.preventDefault(); close(); }}>
    <form onSubmit={confirm}>
      <h2 id="administration-dialog-title">{title}</h2>
      {subject && <strong>{subject}</strong>}
      {note && <p>{note}</p>}
      {editor.action === 'create_user' && <>
        <label>{copy.login}<input name="login" autoFocus autoComplete="off" maxLength={64} required /></label>
        <label>{copy.initialPassword}<input name="password" type="password" autoComplete="new-password" required /></label>
        <label className="administration-checkbox">
          <input name="grant_app_access" type="checkbox" defaultChecked={canGrantAccess} disabled={!canGrantAccess}
            aria-describedby={canGrantAccess ? undefined : 'administration-grant-unavailable'} />
          {copy.allowSignIn}
        </label>
        {!canGrantAccess && <p id="administration-grant-unavailable">{copy.grantUnavailable}</p>}
      </>}
      {editor.action === 'create_group' && <label>{copy.name}
        <input name="name" autoFocus maxLength={64} required /></label>}
      {editor.action === 'set_membership' && <>
        <label>{copy.actions}<select value={adding ? 'add' : 'remove'} autoFocus
          onChange={(event) => setAdding(event.target.value === 'add')}>
          <option value="add">{copy.add}</option><option value="remove">{copy.remove}</option>
        </select></label>
        <label>{copy.users}<select key={String(adding)} name="member" defaultValue="" required>
          <option value="">{copy.choose}</option>
          {users.filter((user) => editor.group.members.includes(user.id) !== adding)
            .map((user) => <option key={user.id} value={user.id}>{user.login}</option>)}
        </select></label>
      </>}
      <div className="actions">
        <button type="button" autoFocus={['set_app_access', 'set_workspace_create', 'set_user_enabled'].includes(editor.action)}
          onClick={close}>{copy.cancel}</button>
        <button className="primary" type="submit">{copy.confirm}</button>
      </div>
    </form>
  </dialog>;
}
