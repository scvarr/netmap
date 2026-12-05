import { useRef, useState } from 'react';
import type { Locale, Theme } from './i18n';

type Values = { 'ui.locale': Locale; 'ui.theme': Theme };
export type SettingId = keyof Values;
type Source = 'default' | 'override';

type Definition<Id extends SettingId> = {
  id: Id;
  category: 'appearance';
  title_key: 'language' | 'theme';
  description_key: 'localeDescription' | 'themeDescription';
  type: 'enum';
  values: Values[Id][];
  default: Values[Id];
  scope: 'user';
  permission: 'app.access';
  application: 'immediate';
};
export type SettingDefinition = { [Id in SettingId]: Definition<Id> }[SettingId];

type Effective = { id: SettingId; value: Values[SettingId]; source: Source };
type Snapshot = { revision: string | null; catalog: SettingDefinition[]; effective: Effective[] };
type SetOverride = { [Id in SettingId]: { operation: 'set'; id: Id; value: Values[Id] } }[SettingId];
type Mutation = SetOverride | { operation: 'reset'; id: SettingId }
  | { operation: 'reset_category'; category: 'appearance' };
type Notice = 'settingsRejected' | 'settingsConflict' | 'settingsUnknown';

type SessionSettings = {
  context: string;
  confirmed: Snapshot | null;
  queue: Mutation[];
  reading: boolean;
  readFailed: boolean;
  notice: Notice | null;
};

function visibleSettings(session: SessionSettings) {
  const { confirmed, reading, readFailed, notice, queue } = session;
  const effective = confirmed?.effective.map((setting) => {
    let value = setting.value;
    let source = setting.source;
    let pending = false;
    for (const change of queue) {
      if (change.operation !== 'reset_category' && change.id !== setting.id) continue;
      pending = true;
      if (change.operation === 'set') {
        value = change.value;
        source = 'override';
      } else {
        value = confirmed.catalog.find((definition) => definition.id === setting.id)!.default;
        source = 'default';
      }
    }
    return { id: setting.id, value, source, pending };
  }) ?? [];
  return { catalog: confirmed?.catalog ?? [], effective, reading, readFailed, notice, saving: queue.length > 0 };
}

class SettingsError extends Error {
  constructor(readonly code: string) { super(code); }
}

async function exchange(context: string, change?: Mutation & { revision: Snapshot['revision'] }) {
  const response = await fetch('/api/auth/settings', {
    method: change ? 'POST' : 'GET',
    cache: 'no-store',
    signal: AbortSignal.timeout(6000),
    headers: {
      'X-NetMap-Settings-Context': context,
      ...(change && { 'Content-Type': 'application/json', 'X-NetMap-CSRF': '1' }),
    },
    body: change && JSON.stringify(change),
  });
  if (response.status >= 500) throw new Error();
  const data = await response.json();
  if (!response.ok && typeof data?.code === 'string') throw new SettingsError(data.code);
  const conflict = response.status === 409;
  if ((!response.ok && !conflict) || !Array.isArray(data?.catalog) ||
      !Array.isArray(data?.effective) || !(data.revision === null || typeof data.revision === 'string')) {
    throw new Error('Invalid settings response');
  }
  return { snapshot: data as Snapshot, conflict };
}

export function useUserSettings(onSessionChanged: () => void) {
  const current = useRef<SessionSettings | null>(null);
  const [state, setState] = useState<ReturnType<typeof visibleSettings> | null>(null);

  function publish(session: SessionSettings) {
    setState(visibleSettings(session));
  }

  function activate(context: string | null) {
    if (context === current.current?.context || (!context && !current.current)) return;
    const session = context && {
      context, confirmed: null, queue: [], reading: false, readFailed: false, notice: null,
    };
    current.current = session || null;
    setState(null);
    if (session) void read(session);
  }

  function sessionChanged(error: unknown) {
    if (!(error instanceof SettingsError) ||
      !['no_session', 'access_denied', 'password_change_required', 'session_changed'].includes(error.code)) return false;
    activate(null);
    onSessionChanged();
    return true;
  }

  async function read(session: SessionSettings) {
    if (session.reading || session.queue.length) return;
    session.reading = true;
    session.readFailed = false;
    publish(session);
    try {
      const { snapshot } = await exchange(session.context);
      if (current.current !== session) return;
      session.confirmed = snapshot;
    } catch (error) {
      if (current.current !== session || sessionChanged(error)) return;
      session.readFailed = true;
    }
    session.reading = false;
    publish(session);
  }

  async function save(session: SessionSettings) {
    while (current.current === session && session.queue.length && session.confirmed) {
      try {
        const { snapshot, conflict } = await exchange(session.context, {
          ...session.queue[0], revision: session.confirmed.revision,
        });
        if (current.current !== session) return;
        session.confirmed = snapshot;
        if (conflict) {
          session.queue = [];
          session.notice = 'settingsConflict';
        } else {
          session.queue.shift();
        }
      } catch (error) {
        if (current.current !== session || sessionChanged(error)) return;
        session.queue = [];
        if (error instanceof SettingsError) {
          session.notice = 'settingsRejected';
        } else {
          session.notice = 'settingsUnknown';
          await read(session);
          return;
        }
      }
      publish(session);
    }
  }

  function change(mutation: Mutation) {
    const session = current.current;
    if (!session?.confirmed || session.reading || session.readFailed) return;
    const start = session.queue.length === 0;
    session.notice = null;
    session.queue.push(mutation);
    publish(session);
    if (start) void save(session);
  }

  return { state, activate, change, retry: () => { if (current.current) void read(current.current); } };
}

export type UserSettings = ReturnType<typeof useUserSettings>;
