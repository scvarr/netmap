import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode, type RefObject } from 'react';
import {
  WorkspaceError, workspaceDescriptionLimit, workspaceNameLimit, workspaceRequest,
  type Metadata, type Workspace, type WorkspaceListResult, type WorkspaceOperation, type WorkspacePermissions,
  type WorkspaceChange, type WorkspaceStateFilter,
} from './workspace-api';
import type { WorkspaceCopy } from './workspace-i18n';

export type WorkspaceSurface = 'map' | 'properties' | 'access';
export type WorkspaceRoute = `/workspaces/${string}`;
type WorkspaceLocation = { id: string; surface: WorkspaceSurface | null };
export type WorkspaceDraft = Metadata & { revision: string; conflicted?: boolean; reviewed?: Workspace };
export type ReadWorkspaceMetadata = (id: string, signal: AbortSignal) => Promise<Workspace | null>;

export function workspaceIdentifiers(workspaces: Workspace[]) {
  const byName = new Map<string, string[]>();
  const identifiers = new Map<string, string>();
  for (const { id, name } of workspaces) {
    const matches = byName.get(name);
    if (matches) matches.push(id);
    else byName.set(name, [id]);
  }
  for (const matches of byName.values()) {
    if (matches.length === 1) continue;
    for (const id of matches) {
      let length = 8;
      while (matches.some((other) => other !== id && other.slice(0, length) === id.slice(0, length))) length++;
      identifiers.set(id, id.slice(0, length));
    }
  }
  return identifiers;
}

export function workspaceLocation(path: string): WorkspaceLocation | null {
  const match = /^\/workspaces\/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})(?:\/(map|properties|access))?$/i.exec(path);
  if (!match) return null;
  const surface = match[2]?.toLowerCase();
  return { id: match[1].toLowerCase(), surface: surface === 'map' || surface === 'properties' || surface === 'access' ? surface : null };
}

export function workspacePath(id: string, surface: WorkspaceSurface | null): WorkspaceRoute {
  return `/workspaces/${id}${surface ? '/' + surface : ''}`;
}

function metadataOf(workspace: Workspace | null): Metadata {
  return { name: workspace?.name ?? '', description: workspace?.description ?? '' };
}

function MetadataFields({ copy, metadata, change, autoFocus, readOnly }: {
  copy: WorkspaceCopy; metadata: Metadata; change: (metadata: Metadata) => void; autoFocus?: boolean; readOnly?: boolean;
}) {
  return <>
    <label>{copy.name}
      <input name="name" required maxLength={workspaceNameLimit} autoFocus={autoFocus} readOnly={readOnly} value={metadata.name}
        onChange={(event) => change({ ...metadata, name: event.target.value })} />
    </label>
    <label>{copy.optionalDescription}
      <textarea name="description" rows={3} maxLength={workspaceDescriptionLimit} readOnly={readOnly} value={metadata.description}
        onChange={(event) => change({ ...metadata, description: event.target.value })} />
    </label>
  </>;
}

function CurrentMetadata({ copy, current }: { copy: WorkspaceCopy; current: Workspace }) {
  return <section className="workspace-current-metadata" aria-label={copy.currentMetadata}>
    <strong>{copy.currentMetadata}</strong>
    <dl><dt>{copy.name}</dt><dd>{current.name}</dd>
      <dt>{copy.description}</dt><dd>{current.description || '—'}</dd></dl>
  </section>;
}

function WorkspaceConflict({ copy, id, readMetadata, useRevision }: {
  copy: WorkspaceCopy; id: string; readMetadata: ReadWorkspaceMetadata; useRevision: (workspace: Workspace) => void;
}) {
  const [current, setCurrent] = useState<Workspace | null>(null);
  const [failed, setFailed] = useState(false);
  const [reading, setReading] = useState(false);
  const read = useRef<AbortController | null>(null);
  const review = useRef<HTMLButtonElement>(null);
  useEffect(() => () => read.current?.abort(), []);
  useEffect(() => { if (current) review.current?.focus(); }, [current]);

  async function load() {
    const controller = new AbortController();
    read.current = controller;
    setCurrent(null);
    setFailed(false);
    setReading(true);
    try {
      const workspace = await readMetadata(id, controller.signal);
      if (!controller.signal.aborted) setCurrent(workspace);
    } catch {
      if (!controller.signal.aborted) setFailed(true);
    } finally {
      if (!controller.signal.aborted) setReading(false);
    }
  }

  return <div className="workspace-conflict">
    <p className="notice error" role="status">{failed ? copy.unavailable : copy.revision_conflict}</p>
    <div className="workspace-actions">
      <button type="button" disabled={reading} onClick={() => void load()}>{reading ? copy.loading : copy.readLatest}</button>
    </div>
    {current && <>
      <CurrentMetadata copy={copy} current={current} />
      <div className="workspace-actions"><button type="button" ref={review}
        onClick={() => useRevision(current)}>{copy.useRevision}</button></div>
    </>}
  </div>;
}

export function WorkspaceStatus({ copy, active }: { copy: WorkspaceCopy; active: boolean }) {
  const state = active ? 'active' : 'archived';
  return <span className="workspace-status" data-state={state}>{copy[state]}</span>;
}

function WorkspaceLifecycle({ copy, workspace, operation, disabled }: {
  copy: WorkspaceCopy; workspace: Workspace; operation: WorkspaceOperation; disabled: boolean;
}) {
  const [confirmation, setConfirmation] = useState<{
    name: string; change: Extract<WorkspaceChange, { expected_lifecycle_revision: string }>;
  } | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const status = useRef<HTMLSpanElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const descriptionId = useId();
  const action = workspace.active ? 'archive' : 'restore';
  const conflict = confirmation && (workspace.id !== confirmation.change.workspace_id ||
    workspace.lifecycle_revision !== confirmation.change.expected_lifecycle_revision);
  const denied = !workspace.can_manage_access;
  const close = () => setConfirmation(null);
  const confirmingArchive = confirmation?.change.action === 'archive';
  const title = copy[confirmingArchive ? 'archiveTitle' : 'restoreTitle'];
  return <div className="workspace-lifecycle">
    <span ref={status} tabIndex={-1}>{copy.state} · <WorkspaceStatus copy={copy} active={workspace.active} /></span>
    {!denied && <button ref={trigger} type="button" aria-disabled={disabled} aria-haspopup="dialog" onClick={() => {
      if (!disabled) setConfirmation({ name: workspace.name, change: {
        action, workspace_id: workspace.id, expected_lifecycle_revision: workspace.lifecycle_revision,
      } });
    }}>{copy[action]}</button>}
    {confirmation && <WorkspaceDialog title={title} descriptionId={descriptionId} initialFocus={cancel}
      close={close} restoreFocus={() => (trigger.current ?? status.current)?.focus()}>
      <div className="workspace-lifecycle-confirmation">
        <h2>{title}</h2>
        <div id={descriptionId}>
          <strong>{confirmation.name}</strong>
          <p>{copy[confirmingArchive ? 'archiveConsequences' : 'restoreConsequences']}</p>
        </div>
        {(denied || conflict) && <p role="status">{copy[denied ? 'workspace_lifecycle_denied' : 'lifecycleConflict']}</p>}
        <div className="workspace-actions">
          <button ref={cancel} type="button" onClick={close}>{copy.cancel}</button>
          <button type="button" className="primary" aria-disabled={disabled || denied || !!conflict} onClick={() => {
            if (disabled || denied || conflict) return;
            close();
            void operation.submit(confirmation.change);
          }}>{copy[confirmation.change.action]}</button>
        </div>
      </div>
    </WorkspaceDialog>}
  </div>;
}

export function WorkspaceProperties({ copy, workspace, draft, change, disabled, submit, readMetadata, operation }: {
  copy: WorkspaceCopy; workspace: Workspace; draft: WorkspaceDraft | undefined;
  change: (draft: WorkspaceDraft | undefined) => void; disabled: boolean; submit: (draft: WorkspaceDraft) => void;
  readMetadata: ReadWorkspaceMetadata;
  operation: WorkspaceOperation;
}) {
  const metadata = draft ?? metadataOf(workspace);
  const stale = draft && (draft.conflicted || draft.revision !== workspace.metadata_revision);
  const apply = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (draft?.reviewed && !stale) apply.current?.focus(); }, [draft?.reviewed, stale]);
  if (!workspace.can_edit_metadata) return <div className="workspace-properties">
    <WorkspaceLifecycle copy={copy} workspace={workspace} operation={operation} disabled={disabled} />
    <MetadataFields metadata={metadataOf(workspace)} copy={copy} readOnly change={() => {}} />
    {draft && <div>
      <p className="notice" role="status">{copy.metadataDraftRetained}</p>
      <MetadataFields metadata={draft} copy={copy} readOnly change={() => {}} />
      <button type="button" onClick={() => change(undefined)}>{copy.discard}</button>
    </div>}
  </div>;
  return <div className="workspace-properties">
    <WorkspaceLifecycle copy={copy} workspace={workspace} operation={operation} disabled={disabled} />
    <form onSubmit={(event) => {
      event.preventDefault();
      if (draft && workspace.can_edit_metadata && !disabled && !stale) submit(draft);
    }}>
      <fieldset disabled={disabled}>
        <MetadataFields metadata={metadata} copy={copy} change={(next) => {
          const same = next.name === workspace.name && next.description === (workspace.description ?? '');
          change(same && !stale ? undefined : { ...draft, ...next, revision: draft?.revision ?? workspace.metadata_revision });
        }} />
        {stale && <WorkspaceConflict copy={copy} id={workspace.id} readMetadata={readMetadata}
          useRevision={(current) => change({
            name: metadata.name, description: metadata.description, revision: current.metadata_revision, reviewed: current,
          })} />}
        {!stale && draft?.reviewed && <>
          <CurrentMetadata copy={copy} current={draft.reviewed} />
          <p role="status">{copy.draftReviewed}</p>
        </>}
        {draft && <div className="workspace-actions">
          <button type="button" onClick={() => change(undefined)}>{copy.discard}</button>
          <button type="submit" ref={apply} className="primary" disabled={!draft.name.trim() || stale}>{copy.apply}</button>
        </div>}
      </fieldset>
    </form>
  </div>;
}

export function WorkspaceOperationNotice({ operation, copy }: { operation: WorkspaceOperation; copy: WorkspaceCopy }) {
  const { feedback, id, refresh, running } = operation;
  if (!feedback && !id && !refresh && !running) return null;
  return <div className={`workspace-notice notice ${feedback === 'applied' ? 'success' : feedback ? 'error' : ''}`} role="status">
    <span>{feedback ? copy[feedback] : running ? copy.creating : copy.unknown}</span>
    {(id || refresh) ? <button type="button" disabled={running} onClick={operation.check}>{id ? copy.check : copy.retry}</button>
      : feedback && <button type="button" onClick={operation.dismiss}>{copy.dismiss}</button>}
    {id && feedback === 'unknown' && <button type="button" disabled={running}
      onClick={() => { if (window.confirm(copy.stopTrackingPrompt)) operation.stopTracking(); }}>{copy.stopTracking}</button>}
  </div>;
}

type Editor = { workspace: Workspace | null; metadata: Metadata; returnFocus: HTMLElement;
  conflicted?: boolean; reviewed?: Workspace };

export type DirectoryPermissions = ReadonlyMap<string, Partial<WorkspacePermissions> | null>;

function applyDirectoryPermissions(result: WorkspaceListResult, state: WorkspaceStateFilter,
                                   permissions?: DirectoryPermissions): WorkspaceListResult {
  return { ...result, items: result.items.flatMap((workspace) => {
    const updated = permissions?.get(workspace.id);
    if (updated === null) return [];
    const current = updated ? { ...workspace, ...updated } : workspace;
    return state === 'all' || current.active === (state === 'active') ? [current] : [];
  }) };
}

export function WorkspaceDirectory({ visible, context, copy, filter, setFilter, state, setState, version, busy, operation,
  open, onDenied, onDraftChange, discardVersion, readMetadata, watchEditor, observePermissions, deferRead, readDirectory }: {
  visible: boolean; context: string; copy: WorkspaceCopy; filter: string; setFilter: (filter: string) => void;
  state: WorkspaceStateFilter; setState: (state: WorkspaceStateFilter) => void;
  version: number; busy: boolean; operation: WorkspaceOperation; open: (id: string) => void;
  onDenied: (error: unknown, workspaceId?: string) => boolean;
  onDraftChange: (dirty: boolean) => void; discardVersion: number;
  readMetadata: ReadWorkspaceMetadata;
  watchEditor: (workspace: Workspace) => () => void;
  observePermissions: (apply: (permissions: DirectoryPermissions) => void) => () => void;
  deferRead: boolean; readDirectory: () => void;
}) {
  const [results, setResults] = useState<WorkspaceListResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [editing, setEditing] = useState<Editor | null>(null);
  const [editorAuthority, setEditorAuthority] = useState<Partial<WorkspacePermissions>>({});
  const search = useRef<HTMLInputElement>(null);
  const editingRef = useRef<Editor | null>(null);
  const pendingPermissions = useRef<Map<string, Partial<WorkspacePermissions> | null> | null>(null);
  const rowFocus = useRef<{ control: Element; link: HTMLButtonElement | null } | null>(null);
  const formDraft = editing && metadataOf(editing.workspace);
  const dirty = Boolean(editing && formDraft &&
    (editing.metadata.name !== formDraft.name || editing.metadata.description !== formDraft.description));
  const blocked = busy || operation.running || operation.id !== null || operation.refresh !== null;
  const staleEditor = editing?.conflicted;
  const editorWorkspaceId = editing?.workspace?.id;
  const editorWorkspace = editing?.workspace && { ...editing.workspace, ...editorAuthority };
  const metadataDenied = editorWorkspace?.can_edit_metadata === false;
  const identifiers = workspaceIdentifiers(results?.items ?? []);
  const apply = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (visible && editing?.reviewed && !staleEditor) apply.current?.focus(); },
    [visible, editing?.reviewed, staleEditor]);

  function setEditor(next: Editor | null) {
    editingRef.current = next;
    setEditing(next);
    const base = metadataOf(next?.workspace ?? null);
    onDraftChange(Boolean(next && (next.metadata.name !== base.name || next.metadata.description !== base.description)));
  }

  useLayoutEffect(() => {
    // Keep a snapshot only within the visible, currently authorised directory.
    setResults(null);
  }, [visible, context]);

  useLayoutEffect(() => {
    setResults((previous) => previous && applyDirectoryPermissions(previous, state));
  }, [state]);

  useLayoutEffect(() => observePermissions((permissions) => {
    const control = document.activeElement;
    const row = control?.closest<HTMLTableRowElement>('tr[data-workspace-id]');
    if (control && row?.dataset.workspaceId && permissions.has(row.dataset.workspaceId)) {
      rowFocus.current = { control, link: row.querySelector('.network-link') };
    }
    const pending = pendingPermissions.current;
    if (pending) {
      for (const [id, value] of permissions) {
        const previous = pending.get(id);
        if (previous === null && !value?.can_read) continue;
        pending.set(id, value && { ...previous, ...value });
      }
    }
    setResults((previous) => previous && applyDirectoryPermissions(previous, state, permissions));
    const id = editingRef.current?.workspace?.id;
    if (!id) return;
    const updated = permissions.get(id);
    if (updated === null) setEditor(null);
    else if (updated) setEditorAuthority((previous) => ({ ...previous, ...updated }));
  }), [context, state]);

  useLayoutEffect(() => {
    const previous = rowFocus.current;
    rowFocus.current = null;
    if (previous && !previous.control.isConnected && document.activeElement === document.body) {
      if (previous.link?.isConnected) previous.link.focus();
      else search.current?.focus();
    }
  }, [results]);

  useLayoutEffect(() => {
    setFailed(false);
    setLoading(visible && !deferRead);
    if (!visible || deferRead) return;
    const controller = new AbortController();
    const permissions = new Map<string, Partial<WorkspacePermissions> | null>();
    pendingPermissions.current = permissions;
    const timer = window.setTimeout(async () => {
      try {
        const response = await workspaceRequest<WorkspaceListResult>(
          context, '?' + new URLSearchParams({ q: filter, state }), undefined, controller.signal,
        );
        if (controller.signal.aborted) return;
        setResults(applyDirectoryPermissions(response, state, permissions));
        const editor = editingRef.current;
        if (editor && !editor.workspace && !response.can_create) setEditor(null);
      } catch (error) {
        if (controller.signal.aborted) return;
        if (onDenied(error)) setResults(null);
        else setFailed(true);
      } finally {
        if (pendingPermissions.current === permissions) pendingPermissions.current = null;
        if (!controller.signal.aborted) setLoading(false);
      }
    }, filter ? 180 : 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
      if (pendingPermissions.current === permissions) pendingPermissions.current = null;
    };
  }, [visible, context, filter, state, version, retry, deferRead]);

  useLayoutEffect(() => {
    if (!visible || !editing?.workspace) return;
    return watchEditor(editing.workspace);
  }, [visible, context, editorWorkspaceId]);

  useEffect(() => { setEditor(null); }, [discardVersion]);
  useEffect(() => () => { editingRef.current = null; onDraftChange(false); }, []);

  function edit(workspace: Workspace | null, returnFocus: HTMLElement) {
    operation.dismiss();
    setEditorAuthority({});
    setEditor({ workspace, metadata: metadataOf(workspace), returnFocus });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (blocked || staleEditor || metadataDenied || !editing?.metadata.name.trim()) return;
    const { workspace, metadata } = editing;
    void operation.submit(workspace ? {
      action: 'edit', workspace_id: workspace.id, expected_revision: workspace.metadata_revision, metadata,
    } : { action: 'create', metadata }, () => {
      if (editingRef.current === editing) setEditor(null);
    }, () => {
      if (editingRef.current === editing) setEditor({ ...editing, conflicted: true });
    });
  }

  return <div className="administration workspace-directory">
    <div className="administration-toolbar">
      {deferRead && <button type="button" className="primary" onClick={() => {
        readDirectory();
        search.current?.focus();
      }}>{copy.readNetworks}</button>}
      {results?.can_create && <button className="primary" type="button" disabled={blocked}
        onClick={(event) => edit(null, event.currentTarget)}>{copy.create}</button>}
      <input className="workspace-search" ref={search} type="search" aria-label={copy.search} placeholder={copy.search}
        value={filter} maxLength={workspaceNameLimit} onChange={(event) => setFilter(event.target.value)} />
      <select className="workspace-state-filter" aria-label={copy.state} value={state}
        onChange={(event) => setState(event.target.value as WorkspaceStateFilter)}>
        <option value="active">{copy.activeNetworks}</option>
        <option value="archived">{copy.archivedNetworks}</option>
        <option value="all">{copy.allNetworks}</option>
      </select>
    </div>
    {failed && <div className="workspace-notice notice error" role="status">
      {copy.unavailable}<button type="button" onClick={() => setRetry(retry + 1)}>{copy.retry}</button>
    </div>}
    <div className="administration-table"><table>
      <caption className="sr-only">{copy.networks}</caption>
      <colgroup><col className="workspace-name-column" /><col /><col className="workspace-state-column" />
        <col className="workspace-actions-column" /></colgroup>
      <thead><tr><th scope="col">{copy.name}</th><th scope="col">{copy.description}</th>
        <th scope="col">{copy.state}</th><th scope="col">{copy.action}</th></tr></thead>
      <tbody aria-busy={loading}>{results?.items.map((workspace) => <tr key={workspace.id} data-workspace-id={workspace.id}>
        <th scope="row"><button className="command network-link" type="button" disabled={busy}
          title={workspace.id} aria-description={workspace.id}
          onClick={() => open(workspace.id)}>{workspace.name}
          {identifiers.has(workspace.id) && <> <span className="workspace-identifier">[{identifiers.get(workspace.id)}]</span></>}
        </button></th>
        <td className="network-description">{workspace.description}</td>
        <td><WorkspaceStatus copy={copy} active={workspace.active} /></td>
        <td><div className="workspace-actions">
          <button type="button" disabled={busy} onClick={() => open(workspace.id)}>{copy.open}</button>
          {workspace.can_edit_metadata && <button type="button" disabled={blocked}
            onClick={(event) => edit(workspace, event.currentTarget)}>{copy.edit}</button>}
        </div></td>
      </tr>)}
      {results?.items.length === 0 && !loading && <tr><td colSpan={4}>{copy.empty}</td></tr>}
      {!results?.items.length && loading && <tr><td colSpan={4}>{copy.loading}</td></tr>}
      </tbody>
    </table></div>
    {visible && editing && <WorkspaceDialog title={editing.workspace ? copy.edit : copy.create}
      restoreFocus={() => {
        if (!search.current?.closest('[hidden]')) {
          if (editing.returnFocus.isConnected && !editing.returnFocus.matches(':disabled')) editing.returnFocus.focus();
          else search.current?.focus();
        }
      }}
      close={() => {
        if (!operation.running && (!dirty || window.confirm(copy.discardPrompt))) setEditor(null);
      }}>
      <form onSubmit={submit}>
        <h2 id="workspace-editor-title">{editing.workspace ? copy.edit : copy.create}</h2>
        {!(staleEditor && operation.feedback === 'revision_conflict') &&
          <WorkspaceOperationNotice operation={operation} copy={copy} />}
        {editorWorkspace && <WorkspaceLifecycle copy={copy} workspace={editorWorkspace} operation={operation} disabled={blocked} />}
        <fieldset disabled={blocked}>
          <MetadataFields copy={copy} metadata={editing.metadata} autoFocus readOnly={metadataDenied}
            change={(metadata) => setEditor({ ...editing, metadata })} />
        </fieldset>
        {metadataDenied && <p className="notice" role="status">{copy.metadataDraftRetained}</p>}
        {!metadataDenied && staleEditor && editing.workspace && <WorkspaceConflict copy={copy} id={editing.workspace.id}
          readMetadata={readMetadata} useRevision={(current) => {
            operation.dismiss();
            setEditor({ ...editing, workspace: current, conflicted: false, reviewed: current });
          }} />}
        {!staleEditor && editing.reviewed && <>
          <CurrentMetadata copy={copy} current={editing.reviewed} />
          <p role="status">{copy.draftReviewed}</p>
        </>}
        <div className="actions">
          <button type="button" disabled={operation.running} onClick={() => {
            if (!dirty || window.confirm(copy.discardPrompt)) setEditor(null);
          }}>{copy.cancel}</button>
          {!metadataDenied && <button className="primary" type="submit" ref={apply} disabled={blocked || staleEditor || !editing.metadata.name.trim()}>
            {editing.workspace ? copy.apply : copy.create}
          </button>}
        </div>
      </form>
    </WorkspaceDialog>}
  </div>;
}

export function WorkspaceDialog({ title, descriptionId, initialFocus, restoreFocus, close, children }: {
  title: string; descriptionId?: string; initialFocus?: RefObject<HTMLElement | null>;
  restoreFocus: () => void; close: () => void; children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    (initialFocus?.current ?? element.querySelector<HTMLInputElement>('input[name="name"]'))?.focus();
    return () => { element.close(); restoreFocus(); };
  }, []);
  return <dialog ref={dialog} className="administration-dialog workspace-editor" aria-label={title}
    aria-describedby={descriptionId} onCancel={(event) => {
      event.preventDefault();
      event.stopPropagation();
      close();
    }}>{children}</dialog>;
}

export function isWorkspaceUnavailable(error: unknown) {
  return error instanceof WorkspaceError && error.code === 'workspace_unavailable';
}
