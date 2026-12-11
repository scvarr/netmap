import { useEffect, useRef, useState } from 'react';
import type { SortDirection, ValueSelection } from './column-filter';
import { LibraryError, libraryRequest, librarySessionDenied, type LibraryDeniedScope, type LibraryRole } from './library-api';
import { ownsTrackedIntent, readTrackedIntent, removeTrackedIntent, storeTrackedIntent } from './operation-receipt';

export const transceiverRoute = '/libraries/transceivers';
export const transceiverEndpoint = '/transceiver-templates';
export type TransceiverRoute = typeof transceiverRoute | `${typeof transceiverRoute}/${string}`;
export const transceiverPath = (id: string): TransceiverRoute => `${transceiverRoute}/${id}`;
export function transceiverForPath(path: string): TransceiverRoute | undefined {
  if (path === transceiverRoute) return path;
  const id = path.slice(transceiverRoute.length + 1);
  if (path.startsWith(transceiverRoute + '/') &&
      /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) return transceiverPath(id.toLowerCase());
}

export const transceiverColumns = [
  'name', 'model', 'manufacturer', 'mount', 'port', 'medium', 'cardinality', 'fiber_type', 'revision', 'state',
] as const;
export type TransceiverColumn = (typeof transceiverColumns)[number];
export type Criteria = { q: string; filters: Partial<Record<TransceiverColumn, ValueSelection>> };
export type TransceiverQuery = Criteria & { sort: TransceiverColumn; direction: SortDirection; page: number; size?: number };
export type TransceiverOptionsQuery = Criteria & { column: TransceiverColumn; search: string; after: string | null };
export type TransceiverState = 'draft' | 'published' | 'published_with_draft' | 'archived';
export type Medium = 'COPPER' | 'FIBER';
export type Fiber = 'SM' | 'MM';
export type TransceiverRow = {
  id: string; name: string; model: string | null; mount_id: string | null; mount: string | null;
  manufacturer_id: string | null; manufacturer: string | null; manufacturer_active: boolean | null;
  manufacturer_identifier: string | null;
  duplicate_name: boolean; display_identifier: string | null;
  mount_identifier: string | null; port_identifier: string | null;
  port_id: string | null; port: string | null; medium: Medium | null; cardinality: number | null;
  fiber_type: Fiber | null; revision: number | null; state: TransceiverState; has_draft: boolean;
};
export type TransceiverPage = {
  items: TransceiverRow[]; total: number; page: number; size: number; page_sizes: number[]; has_any: boolean;
};
export type Metadata = { name: string; model: string | null; description: string | null; manufacturer_id: string | null };
export const specificationFields = ['speed_mbps', 'reach_m', 'tx_wavelength_nm', 'rx_wavelength_nm'] as const;
export type Specification = (typeof specificationFields)[number];
export type Construction = Record<Specification, number | null> & {
  module_port_type_id: string | null; port_type_id: string | null; fiber_type: Fiber | null; notes: string | null;
};
export type DefinitionLabel = { id: string; name: string; display_identifier: string | null };
export type Definition = DefinitionLabel & { active: boolean };
export type PortDefinition = Definition & { medium: Medium; members: string[] };
export type Definitions = {
  mounts: Record<string, Definition>; ports: Record<string, PortDefinition>;
};
export type RevisionReference = { id: string; number: number };
export type Revision = RevisionReference & { construction: Construction };
export type RevisionDetails = Revision & { definitions: Definitions };
export type RevisionPage = { items: RevisionReference[]; next_cursor: number | null };
export type Draft = {
  id: string; generation: number; source_revision_id: string | null; check_id: string | null; construction: Construction;
};
export type Transceiver = Metadata & {
  duplicate_name: boolean; display_identifier: string | null;
  id: string; metadata_revision: string; lifecycle_revision: string; active: boolean;
  current: Revision | null; draft: Draft | null; definitions: Definitions;
  manufacturer: Definition | null;
};

type LifecycleTarget = { id: string; expected_lifecycle_revision: string };
export const lifecycleTarget = (record: Transceiver): LifecycleTarget => ({
  id: record.id, expected_lifecycle_revision: record.lifecycle_revision,
});
export type DraftTarget = LifecycleTarget & { draft_id: string; expected_generation: number };
export const draftTarget = (record: Transceiver, draft: Draft): DraftTarget => ({
  ...lifecycleTarget(record), draft_id: draft.id, expected_generation: draft.generation,
});
export type LifecycleCommand = LifecycleTarget & (
  { action: 'archive' | 'restore' }
  | { action: 'delete'; expected_metadata_revision: string; expected_current_revision: string | null;
      expected_draft: { id: string; generation: number } | null }
);
export type TransceiverCommand =
  | { action: 'create'; data: Metadata }
  | (LifecycleTarget & { action: 'edit_metadata'; expected_revision: string; data: Metadata })
  | (LifecycleTarget & { action: 'open_draft'; expected_revision: string })
  | ({ action: 'save_draft'; data: Construction } & DraftTarget)
  | ({ action: 'check_draft' } & DraftTarget)
  | ({ action: 'publish'; check_id: string } & DraftTarget)
  | ({ action: 'discard_draft'; expected_source_revision: string } & DraftTarget)
  | LifecycleCommand;

export type DefinitionKind = 'port-types' | 'module-port-types';
export type ConstructionReference = {
  kind: 'draft' | 'current' | 'historical'; construction_id: string; number: number | null;
};
type DependencyDefinition = Definition & { medium: Medium | null; cardinality: number | null };
export type TransceiverDependency = ConstructionReference & {
  port: DependencyDefinition | null; mount: DependencyDefinition | null;
};
export type TransceiverUse = ConstructionReference & {
  template_id: string; name: string; model: string | null; active: boolean;
  duplicate_name: boolean; display_identifier: string | null;
};
export type ManufacturerUse = Omit<TransceiverUse, keyof ConstructionReference | 'template_id'> & { id: string };
export type ConstructionIssue =
  | 'port_type_missing' | 'module_port_type_missing' | 'port_type_archived' | 'module_port_type_archived'
  | 'port_type_required' | 'module_port_type_required' | 'fiber_type_required' | 'fiber_type_not_applicable'
  | 'module_port_type_locked';
export type TransceiverOutcome = {
  status: 'applied' | 'missing_target' | 'revision_conflict' | 'draft_conflict' | 'check_conflict'
    | 'invalid_construction' | 'unknown' | 'retired_operation' | 'lifecycle_conflict' | 'invalid_state' | 'definition_in_use'
    | 'manufacturer_unavailable';
  action: TransceiverCommand['action'] | null; id: string | null; metadata_revision: string | null;
  draft_id: string | null; generation: number | null; check_id: string | null;
  revision: RevisionReference | null; duplicate_name: boolean; issues?: ConstructionIssue[];
};
export type TransceiverAccess = {
  context: string; login: string; role: LibraryRole; onSessionChanged: () => void;
  onDenied: (scope?: LibraryDeniedScope) => void;
};

export function reportTransceiverAccess(error: unknown, access: TransceiverAccess, scope: LibraryDeniedScope) {
  if (librarySessionDenied(error)) access.onSessionChanged();
  else if (error instanceof LibraryError && error.code === 'library_access_denied') access.onDenied(scope);
}

const operationPrefix = (login: string) => 'netmap.transceivers.operation.' + encodeURIComponent(login) + '.';
export function pendingTransceiver(login: string): TransceiverRoute | undefined {
  const prefix = operationPrefix(login);
  try {
    for (let index = 0; index < sessionStorage.length; index++) {
      const key = sessionStorage.key(index);
      if (key?.startsWith(prefix)) {
        const target = key.slice(prefix.length);
        const route = target === 'create' ? transceiverRoute : transceiverForPath(transceiverPath(target));
        if (route) return route;
      }
    }
  } catch { /* The active tab can still track an operation in memory. */ }
}

export type OperationResult = { outcome: TransceiverOutcome; command?: TransceiverCommand; recovered: boolean };
type OperationError = 'unknown' | 'invalid_request' | 'intent_conflict' | 'library_access_denied';
export function useTransceiverOperation(access: TransceiverAccess, target: string) {
  const receiptKey = operationPrefix(access.login) + target;
  const [pending, setPending] = useState(() => readTrackedIntent(receiptKey));
  const tracked = useRef(pending);
  const intent = useRef<TransceiverCommand | undefined>(undefined);
  const live = useRef(false);
  const busy = useRef(false);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<OperationError | null>(null);

  useEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, [receiptKey, access.context]);

  function clear(id: string) {
    removeTrackedIntent(receiptKey, id);
    tracked.current = null;
    intent.current = undefined;
    setPending(null);
  }

  async function resolve(id: string, command?: TransceiverCommand): Promise<OperationResult | undefined> {
    busy.current = true;
    setRunning(true);
    setError(null);
    try {
      const outcome = await (command
        ? libraryRequest<TransceiverOutcome>(access.context, transceiverEndpoint + '/operations', undefined,
            { ...command, operation_id: id, confirmed: true })
        : libraryRequest<TransceiverOutcome>(access.context, '/operations/' + id));
      if (!live.current || !ownsTrackedIntent(receiptKey, tracked.current, id)) return;
      if (outcome.status === 'unknown') {
        setError('unknown');
        return;
      }
      const result = { outcome, command: intent.current, recovered: !command };
      clear(id);
      return result;
    } catch (failure) {
      if (!live.current || !ownsTrackedIntent(receiptKey, tracked.current, id)) return;
      const code = failure instanceof LibraryError ? failure.code : null;
      if (command && (code === 'invalid_request' || code === 'intent_conflict' || code === 'library_access_denied')) {
        clear(id);
      }
      reportTransceiverAccess(failure, access, 'write');
      setError(code === 'invalid_request' || code === 'intent_conflict' || code === 'library_access_denied' ? code : 'unknown');
    } finally {
      busy.current = false;
      if (live.current) setRunning(false);
    }
  }

  return {
    pending, running, error,
    submit(command: TransceiverCommand) {
      if (busy.current || tracked.current || access.role === 'auditor') return Promise.resolve(undefined);
      const id = crypto.randomUUID();
      tracked.current = id;
      intent.current = command;
      storeTrackedIntent(receiptKey, id);
      setPending(id);
      return resolve(id, command);
    },
    recover() {
      return tracked.current && !busy.current && access.role !== 'auditor'
        ? resolve(tracked.current) : Promise.resolve(undefined);
    },
    dismissUnknown() {
      if (!busy.current && tracked.current) {
        clear(tracked.current);
        setError(null);
      }
    },
  };
}
