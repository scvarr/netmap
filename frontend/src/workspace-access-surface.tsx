import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { ownsTrackedIntent, readTrackedIntent, removeTrackedIntent, storeTrackedIntent } from './operation-receipt';
import { sessionDenied, WorkspaceError, workspaceRequest, type WorkspaceAccessChange, type WorkspaceRole } from './workspace-api';
import type { WorkspaceCopy } from './workspace-i18n';
import { isWorkspaceUnavailable, WorkspaceDialog } from './workspace-surfaces';

type Group = { id: string; name: string; personal: boolean };
type Assignment = { group: Group; role: WorkspaceRole; revision: string };
type Outcome = { status: 'applied' | 'unknown' | 'intent_conflict' | 'revision_conflict' |
  'protected_target' | 'missing_target' };
type Feedback = 'changeApplied' | 'assignmentConflict' | 'appliedRefreshFailed' |
  'unknown' | 'intent_conflict' | 'protected_target' | 'missing_target';
type Editor = { action: 'assign' | 'change' | 'revoke'; assignment?: Assignment; trigger: HTMLElement };
const roles: readonly WorkspaceRole[] = ['reader', 'editor', 'owner'];
const groupSearchLength = 64;
const receiptPrefix = (context: string) => 'netmap.workspace.access.' + context + '.';
const receiptKey = (context: string, id: string) => receiptPrefix(context) + id;

export function forgetSessionAccessOutcomes(context: string) {
  try {
    const prefix = receiptPrefix(context);
    for (let index = sessionStorage.length - 1; index >= 0; index--) {
      const key = sessionStorage.key(index);
      if (key?.startsWith(prefix)) sessionStorage.removeItem(key);
    }
  } catch { /* The browser may disable tab storage. */ }
}

export function forgetAccessOutcome(context: string, workspaceId: string) {
  const key = receiptKey(context, workspaceId);
  const tracked = readTrackedIntent(key);
  if (tracked) removeTrackedIntent(key, tracked);
}

export function WorkspaceAccessSurface({ context, workspaceId, copy, onDenied, onChanged }: {
  context: string; workspaceId: string; copy: WorkspaceCopy;
  onDenied: (error: unknown) => void; onChanged: () => void;
}) {
  const base = '/' + workspaceId + '/access';
  const key = receiptKey(context, workspaceId);
  const [filter, setFilter] = useState('');
  const [rows, setRows] = useState<Assignment[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [version, setVersion] = useState(0);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [feedback, setFeedback] = useState<Feedback>();
  const [tracking, setTracking] = useState(() => readTrackedIntent(key));
  const trackedId = useRef(tracking);
  const [running, setRunning] = useState(false);
  const active = useRef(false);
  const operation = useRef(false);
  const assign = useRef<HTMLButtonElement>(null);

  function denied(error: unknown) {
    if (sessionDenied(error) || isWorkspaceUnavailable(error) ||
        (error instanceof WorkspaceError && error.code === 'workspace_access_denied')) {
      if (active.current) {
        setRows(null);
        setEditor(null);
        onDenied(error);
      }
      return true;
    }
    return false;
  }

  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  useEffect(() => {
    if (trackedId.current) void check(trackedId.current);
  }, []);

  useEffect(() => {
    setLoading(true);
    setFailed(false);
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const result = await workspaceRequest<Assignment[]>(context, base + '?q=' + encodeURIComponent(filter),
          undefined, controller.signal);
        if (!controller.signal.aborted) setRows(result);
      } catch (error) {
        if (!controller.signal.aborted && !denied(error)) setFailed(true);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, filter ? 180 : 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [context, base, filter, version]);

  function owns(id: string) {
    return active.current && ownsTrackedIntent(key, trackedId.current, id);
  }

  function finishTracking(id: string) {
    removeTrackedIntent(key, id);
    trackedId.current = null;
    setTracking(null);
  }

  function record(id: string, { status }: Outcome) {
    if (!owns(id)) return;
    if (status !== 'unknown') finishTracking(id);
    if (status === 'applied' || status === 'revision_conflict') {
      setVersion((previous) => previous + 1);
      onChanged();
      setFeedback(status === 'applied' ? 'changeApplied' : 'assignmentConflict');
    } else {
      setFeedback(status);
    }
  }

  async function readOutcome(id: string) {
    if (!owns(id)) return;
    try {
      record(id, await workspaceRequest<Outcome>(context, base + '/operations/' + id));
    } catch (error) {
      if (owns(id) && !denied(error)) setFeedback('unknown');
    }
  }

  async function check(id: string) {
    if (operation.current || !owns(id)) return;
    operation.current = true;
    setRunning(true);
    try { await readOutcome(id); }
    finally {
      operation.current = false;
      if (active.current) setRunning(false);
    }
  }

  async function submit(change: WorkspaceAccessChange) {
    if (operation.current || trackedId.current || readTrackedIntent(key)) return;
    const id = crypto.randomUUID();
    operation.current = true;
    trackedId.current = id;
    storeTrackedIntent(key, id);
    setTracking(id);
    setRunning(true);
    setEditor(null);
    setFeedback(undefined);
    try {
      record(id, await workspaceRequest<Outcome>(context, base, { ...change, operation_id: id, confirmed: true }));
    } catch (error) {
      if (owns(id) && !denied(error)) await readOutcome(id);
    } finally {
      operation.current = false;
      if (active.current) setRunning(false);
    }
  }

  const blocked = running || Boolean(tracking) || failed;
  const groupType = (group: Group) => group.personal ? copy.personal : copy.ordinary;
  return <div className="administration workspace-access">
    <div className="administration-toolbar">
      <button className="primary" type="button" ref={assign} aria-disabled={blocked || undefined}
        onClick={(event) => { if (!blocked) setEditor({ action: 'assign', trigger: event.currentTarget }); }}>
        {copy.assignRole}
      </button>
      <input type="search" value={filter} maxLength={groupSearchLength}
        aria-label={copy.searchAssignments} placeholder={copy.searchAssignments}
        onChange={(event) => setFilter(event.target.value)} />
    </div>
    {(feedback || failed || tracking) && <div className="workspace-notice notice" role="status">
      <span>{failed ? (feedback === 'changeApplied' ? copy.appliedRefreshFailed : copy.unavailable)
        : feedback ? copy[feedback] : running ? copy.creating : copy.unknown}</span>
      {failed && <button type="button" onClick={() => setVersion((previous) => previous + 1)}>{copy.retry}</button>}
      {tracking && !running && <>
        <button type="button" onClick={() => void check(tracking)}>{copy.check}</button>
        <button type="button" onClick={() => {
          if (!window.confirm(copy.stopTrackingPrompt)) return;
          if (!owns(tracking)) return;
          finishTracking(tracking);
          setFeedback(undefined);
          setVersion((previous) => previous + 1);
        }}>{copy.stopTracking}</button>
      </>}
    </div>}
    <div className="administration-table"><table>
      <caption className="sr-only">{copy.access}</caption>
      <thead><tr><th scope="col">{copy.group}</th><th scope="col">{copy.groupType}</th>
        <th scope="col">{copy.role}</th><th scope="col">{copy.action}</th></tr></thead>
      <tbody aria-busy={loading}>
        {rows?.map((row) => <tr key={row.group.id}>
          <th scope="row" title={row.group.id}>{row.group.name}</th>
          <td>{groupType(row.group)}</td><td>{copy[row.role]}</td>
          <td><div className="administration-row-actions">
            <button type="button" aria-disabled={blocked || undefined} onClick={(event) => {
              if (!blocked) setEditor({ action: 'change', assignment: row, trigger: event.currentTarget });
            }}>{copy.changeRole}</button>
            <button type="button" aria-disabled={blocked || undefined} onClick={(event) => {
              if (!blocked) setEditor({ action: 'revoke', assignment: row, trigger: event.currentTarget });
            }}>{copy.revokeRole}</button>
          </div></td>
        </tr>)}
        {(rows?.length === 0 || (rows === null && loading)) &&
          <tr><td colSpan={4}>{rows ? copy.noAssignments : copy.loading}</td></tr>}
      </tbody>
    </table></div>
    {editor && <AssignmentDialog editor={editor} copy={copy} context={context} base={base} denied={denied}
      close={() => setEditor(null)} submit={(change) => void submit(change)}
      restoreFocus={() => {
        if (editor.trigger.isConnected && !(editor.action === 'revoke' && operation.current)) editor.trigger.focus();
        else assign.current?.focus();
      }} />}
  </div>;
}

function AssignmentDialog({ editor, copy, context, base, denied, close, submit, restoreFocus }: {
  editor: Editor; copy: WorkspaceCopy; context: string; base: string; denied: (error: unknown) => boolean;
  close: () => void; submit: (change: WorkspaceAccessChange) => void; restoreFocus: () => void;
}) {
  const [query, setQuery] = useState('');
  const [groups, setGroups] = useState<Group[]>([]);
  const [group, setGroup] = useState(editor.assignment?.group.id ?? '');
  const [role, setRole] = useState<WorkspaceRole>(editor.assignment?.role ?? 'reader');
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [version, setVersion] = useState(0);
  const title = copy[editor.action === 'assign' ? 'assignRole' : editor.action === 'change' ? 'changeRole' : 'revokeRole'];

  useEffect(() => {
    if (!query.trim()) return;
    const controller = new AbortController();
    setLoading(true);
    setFailed(false);
    const timer = window.setTimeout(async () => {
      try {
        const result = await workspaceRequest<Group[]>(context, base + '/groups?q=' + encodeURIComponent(query),
          undefined, controller.signal);
        if (!controller.signal.aborted) setGroups(result);
      } catch (error) {
        if (!controller.signal.aborted && !denied(error)) setFailed(true);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 180);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [query, version]);

  function confirm(event: FormEvent) {
    event.preventDefault();
    if (group && !loading && !failed) submit({
      group_id: group, expected_revision: editor.assignment?.revision ?? null,
      role: editor.action === 'revoke' ? null : role,
    });
  }

  return <WorkspaceDialog title={title} close={close} restoreFocus={restoreFocus}>
    <form onSubmit={confirm}>
      <h2>{title}</h2>
      {editor.assignment ? <p>{editor.assignment.group.name} · {copy[editor.assignment.role]}</p> : <>
        <label>{copy.findGroup}<input autoFocus type="search" maxLength={groupSearchLength} value={query}
          onChange={(event) => {
            setGroup(''); setGroups([]); setFailed(false); setLoading(Boolean(event.target.value.trim()));
            setQuery(event.target.value);
          }} /></label>
        {query.trim() && (loading ? <p role="status">{copy.loading}</p>
          : failed ? <p role="status">{copy.unavailable} <button type="button"
            onClick={() => setVersion((previous) => previous + 1)}>{copy.retry}</button></p>
          : !groups.length ? <p role="status">{copy.noGroups}</p>
          : <label>{copy.group}<select required value={group} onChange={(event) => setGroup(event.target.value)}>
            <option value="">{copy.chooseGroup}</option>
            {groups.map((item) => <option key={item.id} value={item.id}>
              {item.name} · {item.personal ? copy.personal : copy.ordinary}
            </option>)}
          </select></label>)}
      </>}
      {editor.action !== 'revoke' && <label>{copy.role}
        <select value={role} onChange={(event) => setRole(event.target.value as WorkspaceRole)}>
          {roles.map((value) => <option value={value} key={value}>{copy[value]}</option>)}
        </select>
      </label>}
      <div className="actions">
        <button type="button" onClick={close}>{copy.cancel}</button>
        <button type="submit" className="primary" disabled={!group || loading || failed || editor.action === 'change' &&
          role === editor.assignment?.role}>{copy.apply}</button>
      </div>
    </form>
  </WorkspaceDialog>;
}
