import { useEffect, useState } from 'react';
import { readTrackedIntent } from './operation-receipt';

export type LibraryRole = 'auditor' | 'operator' | 'administrator';
export const libraryRoute = '/catalogs/port-types';
export const libraryIntentKey = (login: string) => 'netmap.library.operation.' + login;
export const hasPendingLibrary = (login: string) => readTrackedIntent(libraryIntentKey(login)) !== null;
export type PortInput = {
  name: string; description: string | null; color: string; medium: 'COPPER' | 'FIBER'; members: string[];
};
export type PortType = PortInput & { id: string; revision: string; active: boolean; cardinality: number };
export type Group = { group_id: string; name: string; role: LibraryRole | null; revision: string | null; protected: boolean };
export type Page<T> = { items: T[]; next_cursor: string | null };
export type Action = 'archive' | 'restore' | 'delete';
export type Change = { action: 'create'; data: PortInput } |
  { action: 'edit'; id: string; expected_revision: string; data: PortInput } |
  { action: Action; id: string; expected_revision: string } |
  { action: 'assign'; group_id: string; expected_revision: string | null; role: LibraryRole | null };
export type Outcome = {
  status: 'applied' | 'unknown' | 'revision_conflict' | 'missing_target' | 'invalid_state' | 'protected_target';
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
  body?: Change & { operation_id: string; confirmed: true }) {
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

export function useLibraryAuthority(context: string | undefined, onSessionChanged: () => void) {
  const [authority, setAuthority] = useState<{ context: string; role: LibraryRole | null }>();
  const [check, setCheck] = useState(0);
  useEffect(() => {
    if (!context) { setAuthority(undefined); return; }
    const controller = new AbortController();
    let running = false;
    async function read() {
      if (!context || running || document.hidden) return;
      running = true;
      try {
        const role = await libraryRequest<LibraryRole | null>(context, '/authority', controller.signal);
        if (!controller.signal.aborted) setAuthority({ context, role });
      } catch (error) {
        if (!controller.signal.aborted && librarySessionDenied(error)) onSessionChanged();
      } finally { running = false; }
    }
    void read();
    const timer = window.setInterval(read, 15_000);
    window.addEventListener('focus', read);
    document.addEventListener('visibilitychange', read);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener('focus', read);
      document.removeEventListener('visibilitychange', read);
    };
  }, [context, check]);
  return {
    role: authority && authority.context === context ? authority.role : undefined,
    recheck: (readDenied = false) => {
      if (readDenied && context) setAuthority({ context, role: null });
      setCheck((value) => value + 1);
    },
  };
}
