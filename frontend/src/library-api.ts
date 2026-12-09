import { useEffect, useRef, useState } from 'react';
import { readTrackedIntent } from './operation-receipt';
import type { PortOptionsQuery, PortQuery } from './port-type-query';

export type LibraryRole = 'auditor' | 'operator' | 'administrator';
export const libraryRoute = '/catalogs/port-types';
export const catalogRoutes = {
  'port-types': libraryRoute,
  'module-port-types': '/catalogs/module-port-types',
  'module-bay-types': '/catalogs/module-bay-types',
  'mount-families': '/catalogs/mount-families',
  'form-factors': '/catalogs/form-factors',
  'location-types': '/catalogs/location-types',
  'cable-types': '/catalogs/cable-types',
} as const;
export type Catalog = keyof typeof catalogRoutes;
export type CatalogRoute = typeof catalogRoutes[Catalog];
export const catalogs = Object.keys(catalogRoutes) as Catalog[];
export const catalogForPath = (path: string) => catalogs.find((catalog) => catalogRoutes[catalog] === path);
export const libraryIntentKey = (login: string, catalog: Catalog) =>
  catalog === 'port-types' ? 'netmap.library.operation.' + login : 'netmap.library.' + catalog + '.operation.' + login;
export const pendingLibrary = (login: string) =>
  catalogs.find((catalog) => readTrackedIntent(libraryIntentKey(login, catalog)) !== null);
export type NamedInput = { name: string; description: string | null };
export type NamedCatalogRow = NamedInput & { id: string; revision: string; active: boolean };
export type MountInput = NamedInput & { color: string };
export type MountType = MountInput & { id: string; revision: string; active: boolean };
export type LocationType = MountType & { display_identifier: string | null };
export type CableCharacteristics = { medium: 'COPPER' | 'FIBER'; fiber_type: 'SM' | 'MM' | null };
export type CableInput = MountInput & CableCharacteristics;
export type CableType = LocationType & CableCharacteristics;
export type PortInput = MountInput & {
  medium: 'COPPER' | 'FIBER'; members: string[];
};
export type PortType = PortInput & { id: string; revision: string; active: boolean; cardinality: number };
export type MountFamily = NamedCatalogRow;
export type FamilyReference = Pick<MountFamily, 'id' | 'name' | 'active'> & { display_identifier: string | null };
export type FormInput = NamedInput & { mount_family_id: string | null; width_mm: string; height_mm: string };
export type FormFactor = FormInput & NamedCatalogRow & { mount_family: FamilyReference | null };
export type CatalogRow = PortType | MountType | MountFamily | FormFactor | LocationType | CableType;
export type Group = { group_id: string; name: string; role: LibraryRole | null; revision: string | null; protected: boolean };
export type Page<T> = { items: T[]; next_cursor: string | null };
export type ApplicabilityReference = FamilyReference & {
  revision: string; medium: CableCharacteristics['medium'];
};
export type ApplicabilityQuery = { view: 'assigned'; source_id: string; q?: string; cursor?: string | null } |
  { view: 'available'; medium: CableCharacteristics['medium']; q?: string; cursor?: string | null } |
  { view: 'references'; ids: string[] };
export type ApplicabilityPage = Page<ApplicabilityReference> & { source_revision: string | null };
export type ApplicabilityTarget = Pick<ApplicabilityReference, 'id' | 'revision'>;
export type Action = 'archive' | 'restore' | 'delete';
type CatalogInput = PortInput | MountInput | NamedInput | FormInput | CableInput;
export type Change = { action: 'create'; data: CatalogInput; applicability?: ApplicabilityTarget[] } |
  { action: 'edit'; id: string; expected_revision: string; data: CatalogInput; applicability?: ApplicabilityTarget[] } |
  { action: Action; id: string; expected_revision: string } |
  { action: 'assign'; group_id: string; expected_revision: string | null; role: LibraryRole | null };
export type Outcome = {
  status: 'applied' | 'unknown' | 'revision_conflict' | 'missing_target' | 'invalid_state' | 'protected_target' |
    'family_in_use' | 'family_unavailable' | 'applicability_review_required' | 'applicability_unavailable';
  id: string | null; action: Change['action'] | null;
};

export class LibraryError extends Error {
  constructor(readonly code: string) { super(code); }
}

export function librarySessionDenied(error: unknown) {
  return error instanceof LibraryError &&
    ['no_session', 'access_denied', 'password_change_required', 'session_changed'].includes(error.code);
}

export async function libraryRequest<T>(context: string, suffix: string, signal?: AbortSignal,
  body?: Change & { operation_id: string; confirmed: true } | PortQuery | PortOptionsQuery | ApplicabilityQuery) {
  const timeout = AbortSignal.timeout(6000);
  const response = await fetch('/api/auth/library' + suffix, {
    method: body ? 'POST' : 'GET', cache: 'no-store',
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    headers: {
      'X-NetMap-Settings-Context': context,
      ...(body && { 'Content-Type': 'application/json', 'X-NetMap-CSRF': '1' }),
    },
    body: body && JSON.stringify(body),
  });
  if (response.status === 413) throw new LibraryError('invalid_request');
  if (!response.ok) throw new LibraryError((await response.json()).code);
  return await response.json() as T;
}

type Authority = { status: 'loading' | 'unavailable' | 'denied' } |
  { status: 'ready'; role: LibraryRole };
export type LibraryDeniedScope = 'catalog' | 'assignments' | 'write';

export function useLibraryAuthority(context: string | undefined, onSessionChanged: () => void) {
  const [snapshot, setSnapshot] = useState<{ context: string; authority: Authority }>();
  const refresh = useRef<(replace?: boolean) => void>(() => {});
  useEffect(() => {
    if (!context) { setSnapshot(undefined); return; }
    let active: AbortController | null = null;
    async function read(replace = false) {
      if (!context || (active && !replace) || (document.hidden && !replace)) return;
      active?.abort();
      const request = new AbortController();
      active = request;
      try {
        const role = await libraryRequest<LibraryRole | null>(context, '/authority', request.signal);
        if (!request.signal.aborted) {
          setSnapshot({ context, authority: role ? { status: 'ready', role } : { status: 'denied' } });
        }
      } catch (error) {
        if (request.signal.aborted) return;
        if (librarySessionDenied(error)) onSessionChanged();
        else setSnapshot((previous) => previous?.context === context && previous.authority.status !== 'loading'
          ? previous : { context, authority: { status: 'unavailable' } });
      } finally { if (active === request) active = null; }
    }
    const poll = () => void read();
    refresh.current = (replace) => void read(replace);
    poll();
    const timer = window.setInterval(poll, 15_000);
    window.addEventListener('focus', poll);
    document.addEventListener('visibilitychange', poll);
    return () => {
      active?.abort();
      refresh.current = () => {};
      window.clearInterval(timer);
      window.removeEventListener('focus', poll);
      document.removeEventListener('visibilitychange', poll);
    };
  }, [context]);
  const authority: Authority = snapshot && snapshot.context === context ? snapshot.authority : { status: 'loading' };
  return {
    authority,
    role: authority.status === 'ready' ? authority.role : undefined,
    retry: () => {
      if (context && authority.status === 'unavailable') {
        setSnapshot({ context, authority: { status: 'loading' } });
      }
      refresh.current(true);
    },
    recheck: (denied?: LibraryDeniedScope) => {
      if (denied && context) {
        setSnapshot((previous) => {
          if (denied === 'catalog') return { context, authority: { status: 'denied' } };
          if (previous?.context === context && previous.authority.status === 'ready' &&
              (denied === 'write' || previous.authority.role === 'administrator')) {
            return { context, authority: { status: 'ready', role: 'auditor' } };
          }
          return previous;
        });
      }
      refresh.current(true);
    },
  };
}
