import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { Locale } from './i18n';
import { LibraryError, libraryRequest } from './library-api';
import { libraryMessages } from './library-i18n';
import {
  draftTarget, reportTransceiverAccess, transceiverEndpoint, useTransceiverOperation,
  type ConstructionIssue, type DraftTarget, type Metadata, type OperationResult, type Transceiver, type TransceiverAccess,
} from './transceiver-api';
import {
  ConstructionInputs, ConstructionValues, constructionFields, normalizedConstruction, sameConstruction,
  type ConstructionFields,
} from './transceiver-construction';
import { MetadataFields, TransceiverConfirm, normalizeMetadata, templateLabel } from './transceiver-controls';
import { TransceiverHistory } from './transceiver-history';
import { transceiverMessages, type TransceiverCopy } from './transceiver-i18n';

type MetadataEdit = { base: string; value: Metadata };
type DraftEdit = { base: DraftTarget; value: ConstructionFields };
type CheckedDraft = { target: DraftTarget; checkId: string; fields: ConstructionFields; saved: boolean };
type Conflict = 'metadata' | 'draft';

function editorView(context: string, id: string) {
  const saved = history.state?.transceiver;
  return saved?.context === context && saved.id === id ? {
    editing: saved.editing === true, historyOpen: saved.historyOpen === true,
    revision: typeof saved.revision === 'string' ? saved.revision : null,
  } : { editing: false, historyOpen: false, revision: null };
}

function sameMetadata(left: Metadata, right: Metadata) {
  return left.name === right.name && left.model === right.model && left.description === right.description;
}

function sameTarget(left: DraftTarget, right: DraftTarget) {
  return left.draft_id === right.draft_id && left.expected_generation === right.expected_generation;
}

export function TransceiverEditor({ id, access, locale, visible, created, openCatalog, back, onTitle, onChanged, onDirty }: {
  id: string; access: TransceiverAccess; locale: Locale; visible: boolean; created?: { duplicate: boolean };
  openCatalog: (kind: 'mount' | 'port') => void; back: () => void; onTitle: (value: string) => void; onChanged: () => void;
  onDirty: (dirty: boolean) => void;
}) {
  const copy = transceiverMessages[locale];
  const common = libraryMessages[locale];
  const operation = useTransceiverOperation(access, id);
  const [record, setRecord] = useState<Transceiver>();
  const recordRef = useRef<Transceiver | undefined>(undefined);
  const [metaEdit, setMetaEdit] = useState<MetadataEdit>();
  const [draftEdit, setDraftEdit] = useState<DraftEdit>();
  const [initialView] = useState(() => visible ? editorView(access.context, id) : null);
  const [editing, setEditing] = useState(initialView?.editing ?? false);
  const [notice, setNotice] = useState<keyof TransceiverCopy | undefined>(created ? 'created' : undefined);
  const [issues, setIssues] = useState<ConstructionIssue[]>([]);
  const [failure, setFailure] = useState<'refreshFailed' | 'transceiver_template_missing'>();
  const [conflict, setConflict] = useState<Conflict>();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [checked, setChecked] = useState<CheckedDraft>();
  const [historyOpen, setHistoryOpen] = useState(initialView?.historyOpen ?? false);
  const [revision, setRevision] = useState<string | null>(initialView?.revision ?? null);
  const [publication, setPublication] = useState<string>();
  const [forget, setForget] = useState(false);
  const [duplicateName, setDuplicateName] = useState(!!created?.duplicate);
  const read = useRef<AbortController | null>(null);
  const active = useRef(false);
  const chain = useRef(false);
  const publishButton = useRef<HTMLButtonElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const historyButton = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const constructionHeading = useRef<HTMLHeadingElement>(null);
  const canWrite = access.role !== 'auditor';
  const latest = useRef({ access, visible, canWrite, onTitle, onChanged, onDirty });
  latest.current = { access, visible, canWrite, onTitle, onChanged, onDirty };
  const target = record?.draft ? draftTarget(id, record.draft) : undefined;
  const draftFields = record?.draft ? constructionFields(record.draft.construction, record.definitions, locale) : undefined;
  const editedFields = draftEdit && {
    ...draftEdit.value,
    mount: draftEdit.value.mount && (record?.definitions.mounts[draftEdit.value.mount.id] ?? draftEdit.value.mount),
    port: draftEdit.value.port && (record?.definitions.ports[draftEdit.value.port.id] ?? draftEdit.value.port),
  };
  const metaDirty = !!(metaEdit && record && !sameMetadata(metaEdit.value, record));
  const draftDirty = !!(draftEdit && (!record?.draft || !sameConstruction(normalizedConstruction(draftEdit.value), record.draft.construction)));
  const metaConflict = conflict === 'metadata' || !!(metaDirty && metaEdit.base !== record?.metadata_revision);
  const draftConflict = conflict === 'draft' || !!(draftDirty && (!target || !sameTarget(draftEdit.base, target)));
  const locked = !canWrite || busy || operation.running || !!operation.pending || !!failure || loading;
  const inDraft = !record?.current || !!(editing && record.draft) || !!draftEdit;

  function accept(value: Transceiver) {
    recordRef.current = value;
    setRecord(value);
    latest.current.onTitle(templateLabel(value));
  }

  async function refresh() {
    read.current?.abort();
    const request = new AbortController();
    read.current = request;
    setLoading(true);
    setFailure(undefined);
    try {
      const current = await libraryRequest<Transceiver>(access.context, transceiverEndpoint + '/' + id, request.signal);
      if (!request.signal.aborted && active.current) {
        accept(current);
        return current;
      }
    } catch (error) {
      if (request.signal.aborted || !active.current) return;
      if (error instanceof LibraryError && error.code === 'transceiver_template_missing') {
        setFailure(error.code);
        recordRef.current = undefined;
        setRecord(undefined);
      } else {
        reportTransceiverAccess(error, latest.current.access, 'catalog');
        setFailure('refreshFailed');
      }
    } finally {
      if (!request.signal.aborted && active.current) setLoading(false);
    }
  }

  useEffect(() => {
    active.current = true;
    return () => { active.current = false; read.current?.abort(); latest.current.onDirty(false); };
  }, []);

  useEffect(() => {
    if (visible && !chain.current) void refresh();
    if (!visible) { setChecked(undefined); setForget(false); }
    return () => read.current?.abort();
  }, [visible, id, access.context]);

  useEffect(() => {
    if (!canWrite) setChecked(undefined);
  }, [canWrite]);

  useEffect(() => {
    if (visible && location.pathname.endsWith('/' + id)) {
      history.replaceState({ ...history.state, transceiver: { context: access.context, id, editing, historyOpen, revision } }, '');
    }
  }, [access.context, id, visible, editing, historyOpen, revision]);

  useEffect(() => {
    latest.current.onDirty(metaDirty || draftDirty);
  }, [metaDirty, draftDirty]);

  function canContinue() {
    return active.current && latest.current.visible && latest.current.canWrite;
  }

  async function run(work: () => Promise<void>) {
    if (chain.current || !canContinue()) return;
    chain.current = true;
    setBusy(true);
    setNotice(undefined);
    setIssues([]);
    try { await work(); }
    finally {
      chain.current = false;
      if (active.current) setBusy(false);
    }
  }

  async function resolve(result?: OperationResult): Promise<boolean> {
    if (!result || !active.current) return false;
    const { outcome, command } = result;
    if (outcome.status !== 'applied') {
      if (outcome.status === 'revision_conflict' || outcome.status === 'draft_conflict' || outcome.status === 'check_conflict') {
        setConflict(outcome.action === 'edit_metadata' ? 'metadata' : 'draft');
        await refresh();
      } else if (outcome.status === 'invalid_construction') {
        setIssues(outcome.issues ?? []);
      } else {
        setNotice(outcome.status === 'missing_target' ? 'transceiver_template_missing' : 'recordUnavailable');
      }
      return false;
    }

    switch (outcome.action) {
      case 'edit_metadata':
        setMetaEdit(undefined);
        setNotice('metadataSaved');
        setDuplicateName(outcome.duplicate_name);
        if (command?.action === 'edit_metadata' && recordRef.current && outcome.metadata_revision) {
          accept({ ...recordRef.current, ...command.data, metadata_revision: outcome.metadata_revision });
        }
        latest.current.onChanged();
        await refresh();
        break;
      case 'open_draft':
        setEditing(true);
        setNotice('draftOpened');
        latest.current.onChanged();
        await refresh();
        requestAnimationFrame(() => { if (latest.current.visible) constructionHeading.current?.focus(); });
        break;
      case 'save_draft': {
        const current = recordRef.current;
        setDraftEdit(undefined);
        setNotice('saved');
        if (current?.draft && command?.action === 'save_draft' && outcome.generation &&
            current.draft.id === command.draft_id && current.draft.generation === command.expected_generation) {
          const value = editedFields;
          const definitions = { mounts: { ...current.definitions.mounts }, ports: { ...current.definitions.ports } };
          if (value?.mount) definitions.mounts[value.mount.id] = value.mount;
          if (value?.port) definitions.ports[value.port.id] = value.port;
          accept({ ...current, definitions, draft: {
            ...current.draft, generation: outcome.generation, check_id: outcome.check_id, construction: command.data,
          } });
        }
        latest.current.onChanged();
        break;
      }
      case 'check_draft':
        setNotice('checked');
        break;
      case 'publish':
        setChecked(undefined);
        setDraftEdit(undefined);
        setEditing(false);
        setHistoryOpen(false);
        setRevision(null);
        setPublication(outcome.revision?.id);
        setNotice('publishedNotice');
        latest.current.onChanged();
        await refresh();
        requestAnimationFrame(() => { if (latest.current.visible) (editButton.current ?? heading.current)?.focus(); });
        break;
    }
    if (result.recovered && (outcome.action === 'save_draft' || outcome.action === 'check_draft')) await refresh();
    return true;
  }

  const recovered = useRef(false);
  useEffect(() => {
    if (visible && canWrite && !loading && operation.pending && !operation.running && !recovered.current) {
      recovered.current = true;
      void run(async () => { await resolve(await operation.recover()); });
    }
  }, [visible, canWrite, loading]);

  function saveMetadata(event: FormEvent) {
    event.preventDefault();
    if (!record || !metaEdit || locked || metaConflict) return;
    const data = normalizeMetadata(metaEdit.value);
    if (!data.name) { setNotice('requiredName'); return; }
    void run(async () => { await resolve(await operation.submit({
      action: 'edit_metadata', id, data, expected_revision: metaEdit.base,
    })); });
  }

  function startEditing(keep?: ConstructionFields) {
    if (!record?.current || locked) return;
    const source = record.current.id;
    void run(async () => {
      const result = await operation.submit({ action: 'open_draft', id, expected_revision: source });
      if (!await resolve(result)) return;
      const current = recordRef.current;
      if (!current?.draft || current.draft.id !== result?.outcome.draft_id) return;
      if (keep) {
        // A draft appeared while the conflict was being resolved. Review any
        // changes made there before rebasing local input onto its generation.
        if (current.draft.generation !== 1 || current.draft.generation !== result.outcome.generation) {
          setConflict('draft');
          return;
        }
        const stored = constructionFields(current.draft.construction, current.definitions, locale);
        setDraftEdit({ base: draftTarget(id, current.draft), value: { ...keep, mount: stored.mount } });
        setNotice('conflictRebased');
      }
      setConflict((previous) => previous === 'draft' ? undefined : previous);
    });
  }

  const prepare = (mode: 'save' | 'check' | 'publish') => {
    const draft = record?.draft;
    if (!draft || !target || locked || draftConflict || (mode === 'check' && draftDirty)) return;
    const data = draftEdit ? normalizedConstruction(draftEdit.value) : draft.construction;
    if (!data) { setNotice('numberFormat'); return; }
    void run(async () => {
      let candidate = target;
      let saved = false;
      if (!sameConstruction(data, draft.construction)) {
        const result = await operation.submit({ action: 'save_draft', ...candidate, data });
        if (!await resolve(result) || !canContinue() || !result?.outcome.draft_id || !result.outcome.generation) return;
        candidate = { id, draft_id: result.outcome.draft_id, expected_generation: result.outcome.generation };
        saved = true;
      }
      if (mode === 'save') { await refresh(); return; }
      const result = await operation.submit({ action: 'check_draft', ...candidate });
      if (!await resolve(result) || !canContinue() || !result?.outcome.check_id) return;
      if (saved) setNotice('saved');
      const fresh = await refresh();
      if (!fresh || !canContinue()) return;
      if (!fresh.draft || !sameTarget(candidate, draftTarget(id, fresh.draft)) || fresh.draft.check_id !== result.outcome.check_id) {
        setNotice('changedBeforePublish');
        setConflict('draft');
        return;
      }
      if (mode === 'publish') setChecked({ target: candidate, checkId: fresh.draft.check_id,
        fields: constructionFields(fresh.draft.construction, fresh.definitions, locale), saved });
    });
  };

  function publish() {
    if (!checked || locked || draftDirty || draftConflict || !target || !sameTarget(target, checked.target) ||
        record?.draft?.check_id !== checked.checkId) return;
    const candidate = checked;
    setChecked(undefined);
    void run(async () => { await resolve(await operation.submit({
      action: 'publish', ...candidate.target, check_id: candidate.checkId,
    })); });
  }

  function rebaseDraft() {
    if (!draftEdit) { setConflict((value) => value === 'draft' ? undefined : value); return; }
    if (!target || !draftFields) { startEditing(draftEdit.value); return; }
    setDraftEdit({ base: target, value: record?.current ? { ...draftEdit.value, mount: draftFields.mount } : draftEdit.value });
    setConflict((value) => value === 'draft' ? undefined : value);
    setNotice('conflictRebased');
  }

  const currentFields = record?.current ? constructionFields(record.current.construction, record.definitions, locale) : undefined;
  const restorePublish = () => {
    if (latest.current.visible) requestAnimationFrame(() => (publishButton.current ?? editButton.current ?? heading.current)?.focus());
  };
  return <div className="transceiver-form">
    <div className="workspace-actions transceiver-navigation">
      <button type="button" onClick={back}>{copy.back}</button>
      {record?.current && !historyOpen && <button ref={historyButton} type="button" onClick={() => setHistoryOpen(true)}>{copy.history}</button>}
    </div>
    <h2 ref={heading} tabIndex={-1}>{record?.name ?? copy.editor}</h2>
    <div className="workspace-actions" role="status">
      {loading && common.loading}
      {notice && copy[notice]}
      {duplicateName && copy.duplicate}
      {!canWrite && copy.writeRevoked}
      {operation.error ? common[operation.error] : operation.pending && !operation.running ? common.unknown : null}
      {operation.running && common.working}
      {operation.pending && canWrite && <>
        <button type="button" disabled={busy || operation.running} onClick={() => void run(async () => {
          await resolve(await operation.recover());
        })}>{common.check}</button>
        <button type="button" disabled={busy || operation.running} onClick={() => setForget(true)}>{copy.discardReceipt}</button>
      </>}
    </div>
    {issues.length > 0 && <ul role="alert">{issues.map((issue) => <li key={issue}>{copy[issue]}</li>)}</ul>}
    {failure && <div role="alert" className="workspace-actions">{copy[failure]}
      <button type="button" disabled={busy || loading} onClick={() => void refresh()}>{common.retry}</button>
    </div>}
    {historyOpen && <TransceiverHistory access={access} locale={locale} id={id} visible={visible}
      revision={revision} select={setRevision} close={() => {
        setHistoryOpen(false); setRevision(null);
        requestAnimationFrame(() => historyButton.current?.focus());
      }} />}
    {record && !historyOpen && <>
      <form className="transceiver-section" onSubmit={saveMetadata}>
        <h3>{copy.metadata}</h3>
        <MetadataFields value={metaEdit?.value ?? record} locale={locale} locked={locked}
          change={(value) => setMetaEdit({ base: metaEdit?.base ?? record.metadata_revision, value })} />
        {metaDirty && <p role="status">{copy.unsavedMetadata}</p>}
        {metaConflict && <div className="transceiver-conflict">
          <p role="alert">{copy.conflict}</p>
          <details open><summary>{copy.serverValues}</summary>
            <dl className="transceiver-values">
              <div><dt>{copy.name}</dt><dd>{record.name}</dd></div>
              <div><dt>{copy.model}</dt><dd>{record.model || '—'}</dd></div>
              <div className="transceiver-wide"><dt>{copy.description}</dt><dd>{record.description || '—'}</dd></div>
            </dl>
          </details>
          <div className="workspace-actions">
            <button type="button" disabled={locked} onClick={() => {
              if (metaEdit) setMetaEdit({ ...metaEdit, base: record.metadata_revision });
              setConflict((value) => value === 'metadata' ? undefined : value); setNotice('conflictRebased');
            }}>{copy.keepInput}</button>
            <button type="button" disabled={loading || !!failure} onClick={() => {
              setMetaEdit(undefined); setConflict((value) => value === 'metadata' ? undefined : value);
            }}>{copy.useServer}</button>
          </div>
        </div>}
        {canWrite && <div className="workspace-actions"><button type="submit" disabled={locked || !metaDirty || metaConflict}>
          {copy.saveMetadata}
        </button></div>}
      </form>

      <section className="transceiver-section">
        <h3 ref={constructionHeading} tabIndex={-1}>
          {inDraft ? canWrite ? copy.editing : copy.draft : copy.current}{!inDraft && record.current ? ' №' + record.current.number : ''}
        </h3>
        {inDraft && (draftEdit || draftFields) && (canWrite || draftEdit
          ? <ConstructionInputs fields={(editedFields ?? draftFields)!} mountLocked={!!record.current} locked={locked}
            access={access} visible={visible} locale={locale} openCatalog={openCatalog} change={(value) => {
              const base = draftEdit?.base ?? target;
              if (base) setDraftEdit({ base, value });
            }} />
          : <ConstructionValues fields={draftFields!} locale={locale} />)}
        {!inDraft && currentFields && (!publication || publication === record.current?.id || !loading && !failure) &&
          <ConstructionValues fields={currentFields} locale={locale} />}
        {draftDirty && <p role="status">{copy.unsavedConstruction}</p>}
        {draftConflict && <div className="transceiver-conflict">
          <p role="alert">{copy.conflict}</p>
          <details open><summary>{copy.serverValues}</summary>
            {(draftFields ?? currentFields) && <ConstructionValues fields={(draftFields ?? currentFields)!} locale={locale} />}
          </details>
          <div className="workspace-actions">
            <button type="button" disabled={locked} onClick={rebaseDraft}>{copy.keepInput}</button>
            <button type="button" disabled={loading || !!failure} onClick={() => {
              if (!record.draft) setEditing(false);
              setDraftEdit(undefined); setConflict((value) => value === 'draft' ? undefined : value);
            }}>{copy.useServer}</button>
          </div>
        </div>}
        {canWrite && inDraft && record.draft && <div className="workspace-actions">
          <button ref={publishButton} type="button" className="primary" disabled={locked || draftConflict}
            onClick={() => prepare('publish')}>{copy.publish}</button>
          <button type="button" disabled={locked || draftConflict || !draftDirty} onClick={() => prepare('save')}>{copy.saveDraft}</button>
          <button type="button" disabled={locked || draftConflict || draftDirty} onClick={() => prepare('check')}>{copy.checkDraft}</button>
        </div>}
        {canWrite && !inDraft && <div className="workspace-actions">
          <button ref={editButton} type="button" className="primary" disabled={locked || draftConflict}
            onClick={() => startEditing()}>{copy.edit}</button>
        </div>}
      </section>
    </>}
    {visible && canWrite && checked && <TransceiverConfirm title={copy.confirmPublish} description={copy.publishQuestion}
      cancel={common.cancel} confirm={copy.publish} close={() => setChecked(undefined)} apply={publish} restoreFocus={restorePublish}
      blocked={locked || draftDirty || draftConflict || !target || !sameTarget(target, checked.target) || record?.draft?.check_id !== checked.checkId}>
      <p>{record?.name}{record?.model && ' · ' + record.model}</p>
      {checked.saved && <p>{copy.savedBeforePublish}</p>}
      {metaDirty && <p>{copy.unsavedMetadata}</p>}
      <ConstructionValues fields={checked.fields} locale={locale} />
    </TransceiverConfirm>}
    {visible && canWrite && forget && <TransceiverConfirm title={copy.discardReceiptQuestion}
      description={copy.discardReceiptDescription} cancel={common.cancel} confirm={copy.discardReceipt}
      close={() => setForget(false)} restoreFocus={() => heading.current?.focus()} apply={() => {
        setForget(false);
        void run(async () => { if (await refresh()) operation.dismissUnknown(); });
      }} />}
  </div>;
}
