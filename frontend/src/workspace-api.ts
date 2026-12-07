import { useRef, useState } from 'react';
import { ownsTrackedIntent, readTrackedIntent, removeTrackedIntent, storeTrackedIntent } from './operation-receipt';

export const workspaceNameLimit = 120;
export const workspaceDescriptionLimit = 500;
export const openWorkspacesBatchLimit = 50;

export type WorkspaceRole = 'reader' | 'editor' | 'owner';
export type WorkspaceStateFilter = 'active' | 'archived' | 'all';
type LifecycleAction = 'archive' | 'restore';
export type Workspace = {
  id: string; name: string; description: string | null; metadata_revision: string; active: boolean;
  lifecycle_revision: string;
  role: WorkspaceRole; can_read: boolean; can_write: boolean; can_edit_metadata: boolean; can_manage_access: boolean;
};
export type WorkspacePermissions = Pick<Workspace,
  'role' | 'can_read' | 'can_write' | 'can_edit_metadata' | 'can_manage_access' | 'active' | 'lifecycle_revision'>;

export function workspacePermissions({
  role, can_read, can_write, can_edit_metadata, can_manage_access, active, lifecycle_revision,
}: Workspace): WorkspacePermissions {
  return { role, can_read, can_write, can_edit_metadata, can_manage_access, active, lifecycle_revision };
}
export type WorkspaceAccessChange = { group_id: string; expected_revision: string | null; role: WorkspaceRole | null };
export type SystemMap = { workspace: Workspace; id: string };
export type WorkspaceListResult = { items: Workspace[]; can_create: boolean };
export type Metadata = { name: string; description: string };
export type WorkspaceChange = { action: 'create'; metadata: Metadata } |
  { action: 'edit'; workspace_id: string; expected_revision: string; metadata: Metadata } |
  { action: LifecycleAction; workspace_id: string; expected_lifecycle_revision: string };
type Status = 'applied' | 'unknown' | 'revision_conflict' | 'intent_conflict';
type Outcome = { status: Status; workspace_id: string | null; action: WorkspaceChange['action'] | null };
export type AppliedWorkspace = { workspace_id: string; action: WorkspaceChange['action'] };
type Feedback = Status | 'appliedRefreshFailed' | 'lifecycleConflict' | 'invalid_request' |
  'workspace_create_denied' | 'workspace_metadata_denied' | 'workspace_lifecycle_denied';
type Refresh = { receipt: AppliedWorkspace; result: 'applied' | 'lifecycleConflict' };

export class WorkspaceError extends Error {
  constructor(readonly code: string) { super(code); }
}

export function sessionDenied(error: unknown) {
  return error instanceof WorkspaceError &&
    ['no_session', 'access_denied', 'password_change_required', 'session_changed'].includes(error.code);
}

export async function workspaceRequest<T>(context: string, suffix = '',
  body?: (WorkspaceChange | WorkspaceAccessChange) & { operation_id: string; confirmed: true }, signal?: AbortSignal) {
  const timeout = AbortSignal.timeout(6000);
  const response = await fetch('/api/auth/workspaces' + suffix, {
    method: body ? 'POST' : 'GET',
    cache: 'no-store',
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    headers: {
      'X-NetMap-Settings-Context': context,
      ...(body && { 'Content-Type': 'application/json', 'X-NetMap-CSRF': '1' }),
    },
    body: body && JSON.stringify(body),
  });
  if (!response.ok) throw new WorkspaceError((await response.json()).code);
  return await response.json() as T;
}

const intentKey = (login: string) => 'netmap.workspace.operation.' + login;
export const hasPendingWorkspace = (login: string) => readTrackedIntent(intentKey(login)) !== null;

type Tracking = { context: string; key: string; id: string | null; running: boolean;
  onCommit?: () => void; onConflict?: () => void };
type OperationState = { id: string | null; running: boolean; feedback: Feedback | null; refresh: Refresh | null };
const idle: OperationState = { id: null, running: false, feedback: null, refresh: null };

export function useWorkspaceOperation(
  readCurrent: (receipt: AppliedWorkspace, context: string) => Promise<boolean | null>,
  onDenied: (error: unknown, workspaceId?: string) => boolean,
) {
  const tracking = useRef<Tracking | null>(null);
  const [state, setState] = useState<OperationState>(idle);

  function activate(context: string | null, login?: string) {
    if (context === tracking.current?.context || (!context && !tracking.current)) return;
    tracking.current = context && login ? { context, key: intentKey(login), id: readTrackedIntent(intentKey(login)), running: false } : null;
    const active = tracking.current;
    setState({ ...idle, id: active?.id ?? null });
    if (active?.id) void check(active);
  }

  function owns(active: Tracking, id: string) {
    return tracking.current === active && ownsTrackedIntent(active.key, active.id, id);
  }

  function forget(active: Tracking, id: string) {
    removeTrackedIntent(active.key, id);
    active.id = null;
    active.onCommit = undefined;
    active.onConflict = undefined;
    setState((previous) => ({ ...previous, id: null }));
  }

  async function refresh(active: Tracking, pending: Refresh) {
    const read = await readCurrent(pending.receipt, active.context);
    if (tracking.current === active) {
      setState((previous) => ({ ...previous,
        feedback: read === false && pending.result === 'applied' ? 'appliedRefreshFailed' : pending.result,
        refresh: read === false ? pending : null,
      }));
    }
  }

  async function record(active: Tracking, id: string, outcome: Outcome) {
    if (!owns(active, id)) return false;
    const onCommit = active.onCommit;
    const onConflict = active.onConflict;
    if (outcome.status !== 'unknown') forget(active, id);
    if (outcome.status === 'applied' && outcome.workspace_id && outcome.action) {
      setState((previous) => ({ ...previous, feedback: 'applied' }));
      onCommit?.();
      await refresh(active, { receipt: { workspace_id: outcome.workspace_id, action: outcome.action }, result: 'applied' });
      return tracking.current === active;
    }
    if (outcome.status === 'revision_conflict' && outcome.workspace_id &&
        (outcome.action === 'archive' || outcome.action === 'restore')) {
      await refresh(active, {
        receipt: { workspace_id: outcome.workspace_id, action: outcome.action }, result: 'lifecycleConflict',
      });
      return false;
    }
    if (outcome.status === 'revision_conflict') onConflict?.();
    setState((previous) => ({ ...previous, feedback: outcome.status }));
    return false;
  }

  async function readOutcome(active: Tracking, id: string) {
    try {
      return await record(active, id, await workspaceRequest<Outcome>(active.context, '/operations/' + id));
    } catch (error) {
      if (owns(active, id) && !onDenied(error)) {
        setState((previous) => ({ ...previous, feedback: 'unknown' }));
      }
      return false;
    }
  }

  function finish(active: Tracking) {
    active.running = false;
    if (tracking.current === active) setState((previous) => ({ ...previous, running: false }));
  }

  async function check(active = tracking.current) {
    if (!active || active.running || (!active.id && !state.refresh)) return;
    active.running = true;
    setState((previous) => ({ ...previous, running: true }));
    try {
      if (active.id) await readOutcome(active, active.id);
      else if (state.refresh) await refresh(active, state.refresh);
    } finally { finish(active); }
  }

  async function submit(change: WorkspaceChange, onCommit?: () => void, onConflict?: () => void) {
    const active = tracking.current;
    if (!active || active.running || active.id || state.refresh) return false;
    const id = crypto.randomUUID();
    active.id = id;
    active.running = true;
    active.onCommit = onCommit;
    active.onConflict = onConflict;
    storeTrackedIntent(active.key, id);
    setState({ ...idle, id, running: true });
    try {
      const outcome = await workspaceRequest<Outcome>(active.context, '', { ...change, operation_id: id, confirmed: true });
      return await record(active, id, outcome);
    } catch (error) {
      if (!owns(active, id)) return false;
      if (error instanceof WorkspaceError &&
          ['invalid_request', 'workspace_create_denied', 'workspace_metadata_denied', 'workspace_lifecycle_denied',
            'workspace_unavailable'].includes(error.code)) {
        forget(active, id);
        if (error.code !== 'workspace_unavailable') {
          setState((previous) => ({ ...previous, feedback: error.code as Feedback }));
        }
        onDenied(error, change.action === 'create' ? undefined : change.workspace_id);
        return false;
      }
      // Transport failures may follow a commit. Read the original intent and never retry the write automatically.
      if (!onDenied(error)) return await readOutcome(active, id);
      return false;
    } finally { finish(active); }
  }

  function stopTracking() {
    const active = tracking.current;
    if (!active?.id || active.running || !owns(active, active.id)) return;
    forget(active, active.id);
    setState(idle);
  }

  function forgetRefresh(workspaceId: string) {
    setState((previous) => previous.refresh?.receipt.workspace_id === workspaceId
      ? { ...previous, refresh: null, feedback: previous.refresh.result } : previous);
  }

  return { ...state, activate, check: () => void check(), submit, stopTracking, forgetRefresh,
    dismiss: () => setState((previous) => ({ ...previous, feedback: null })) };
}

export type WorkspaceOperation = ReturnType<typeof useWorkspaceOperation>;
