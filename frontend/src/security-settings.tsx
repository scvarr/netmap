import { useEffect, useRef, useState } from 'react';
import { securityMessages, type PolicyId } from './security-i18n';
import type { Copy, Locale } from './i18n';

type Group = keyof typeof securityMessages.en.groups;
type Unit = keyof typeof securityMessages.en.units;
type Definition = { group: Group; unit: Unit; default: number; minimum: number; maximum: number };
type Effective = { value: number; source: 'default' | 'override' };
type Snapshot = {
  revision: string | null;
  catalog: Record<PolicyId, Definition>;
  effective: Record<PolicyId, Effective>;
};
type Draft = Partial<Record<PolicyId, string | null>>;
type Intent = { id: string; phase: 'submitted' | 'unknown' };
const outcomeStatuses = [
  'applied', 'revision_conflict', 'invalid_policy', 'confirmation_required', 'intent_conflict', 'unknown',
] as const;
type Outcome = {
  status: typeof outcomeStatuses[number];
  sessions_revoked: boolean;
};

const root = '/api/auth/security-policy';
const storageKey = (login: string) => `netmap.securityPolicy.intent.${login}`;

export function pendingPolicyIntent(login: string) {
  try { return sessionStorage.getItem(storageKey(login)); }
  catch { return null; }
}

class PolicyError extends Error {
  constructor(readonly code: string) { super(code); }
}

async function exchange<T>(context: string, path: string, signal?: AbortSignal, payload?: object): Promise<T> {
  const timeout = AbortSignal.timeout(6000);
  const response = await fetch(root + path, {
    method: payload ? 'POST' : 'GET',
    cache: 'no-store',
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    headers: {
      'X-NetMap-Settings-Context': context,
      ...(payload && { 'Content-Type': 'application/json', 'X-NetMap-CSRF': '1' }),
    },
    body: payload && JSON.stringify(payload),
  });
  const result = await response.json();
  if (!response.ok) throw new PolicyError(result.code);
  return result as T;
}

export type SecurityAccess = {
  login: string;
  context: string;
  onDraftChange: (hasDraft: boolean) => void;
  onSessionChanged: (revoked?: boolean) => void;
};

export function SecuritySettings({ access, copy, locale, query, readOnly }: {
  access: SecurityAccess; copy: Copy; locale: Locale; query: string; readOnly: boolean;
}) {
  const { login, context, onDraftChange, onSessionChanged } = access;
  const labels = securityMessages[locale];
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [draft, setDraft] = useState<Draft>({});
  const [intent, setIntent] = useState<Intent | null>(() => {
    const id = pendingPolicyIntent(login);
    return id ? { id, phase: 'unknown' } : null;
  });
  const [notice, setNotice] = useState<keyof typeof labels.notices | null>(null);
  const [busy, setBusy] = useState(false);
  const active = useRef<AbortController | null>(null);
  const running = useRef(false);

  function updateDraft(next: Draft) {
    onDraftChange(Object.keys(next).length > 0);
    setDraft(next);
  }

  function forgetIntent() {
    sessionStorage.removeItem(storageKey(login));
    setIntent(null);
  }

  function markUnknown() {
    setIntent((current) => current && { id: current.id, phase: 'unknown' });
    setNotice('unknown');
  }

  function handleError(error: unknown, fallback: 'unknown' | 'read_error' | 'applied_read_error') {
    if (error instanceof PolicyError && [
      'no_session', 'access_denied', 'password_change_required', 'session_changed', 'policy_access_denied',
    ].includes(error.code)) {
      setSnapshot(null);
      onSessionChanged();
    } else if (fallback === 'unknown') {
      markUnknown();
    } else {
      setNotice(fallback);
    }
  }

  async function run(task: (signal: AbortSignal) => Promise<void>, fallback: 'unknown' | 'read_error') {
    if (!active.current || running.current) return;
    const signal = active.current.signal;
    running.current = true;
    setBusy(true);
    try {
      await task(signal);
    } catch (error) {
      if (!signal.aborted) handleError(error, fallback);
    } finally {
      if (!signal.aborted) {
        running.current = false;
        setBusy(false);
      }
    }
  }

  async function read(signal: AbortSignal) {
    const next = await exchange<Snapshot>(context, '', signal);
    if (!signal.aborted) setSnapshot(next);
  }

  async function accept(outcome: Outcome, signal: AbortSignal, submittedDraft?: Draft) {
    if (signal.aborted) return;
    if (!outcome || !outcomeStatuses.includes(outcome.status) || typeof outcome.sessions_revoked !== 'boolean') {
      throw new Error('Invalid policy outcome');
    }
    if (outcome.status === 'unknown') {
      markUnknown();
      return;
    }
    setNotice(outcome.status);
    if (outcome.status === 'applied' && outcome.sessions_revoked && submittedDraft) {
      // Keep the receipt ID until it has been read with the new session.
      onSessionChanged(true);
      return;
    }
    forgetIntent();
    if (outcome.status !== 'applied' && submittedDraft) updateDraft(submittedDraft);
    if (!submittedDraft || outcome.status === 'revision_conflict' || outcome.status === 'applied') {
      setSnapshot(null);
      try {
        await read(signal);
      } catch (error) {
        if (!signal.aborted) handleError(error, outcome.status === 'applied' ? 'applied_read_error' : 'read_error');
      }
    }
  }

  function resolve(operation: string) {
    void run(async (signal) => {
      const result = await exchange<Outcome>(context, `/operations/${encodeURIComponent(operation)}`, signal);
      await accept(result, signal);
      if (result.status === 'unknown' && !signal.aborted) await read(signal);
    }, 'unknown');
  }

  useEffect(() => {
    const controller = new AbortController();
    active.current = controller;
    running.current = false;
    const operation = pendingPolicyIntent(login);
    if (operation) resolve(operation);
    else void run(read, 'read_error');
    return () => { controller.abort(); active.current = null; };
  }, [context, login]);

  const ids = snapshot ? Object.keys(snapshot.catalog) as PolicyId[] : [];
  const changed = ids.filter((id) => draft[id] !== undefined);
  const disabled = readOnly || busy || intent !== null;
  const matches = ids.filter((id) => [id, ...labels.fields[id], labels.groups[snapshot!.catalog[id].group]]
    .some((text) => text.toLocaleLowerCase(locale).includes(query)));
  const groups = [...new Set(matches.map((id) => snapshot!.catalog[id].group))];

  function effectiveDraft(id: PolicyId) {
    return draft[id] === null ? snapshot!.catalog[id].default
      : draft[id] === undefined ? snapshot!.effective[id].value : Number(draft[id]);
  }

  function apply() {
    if (!active.current || running.current || !snapshot || disabled || !changed.length) return;
    if (changed.some((id) => draft[id] === '' || !Number.isInteger(effectiveDraft(id)))) {
      setNotice('invalid_policy');
      return;
    }
    const revokes = changed.some((id) => snapshot.catalog[id].group === 'sessions' &&
      effectiveDraft(id) !== snapshot.effective[id].value);
    const summary = changed.map((id) => `${labels.fields[id][0]} → ${effectiveDraft(id)} ${labels.units[snapshot.catalog[id].unit]}`);
    const effects = [...new Set(changed.map((id) => snapshot.catalog[id].group))]
      .filter((group) => group !== 'sessions' || revokes)
      .map((group) => labels.effects[group]);
    if (!window.confirm([labels.confirm, ...summary, '', ...effects].join('\n'))) return;
    const operation_id = crypto.randomUUID();
    try { sessionStorage.setItem(storageKey(login), operation_id); }
    catch { setNotice('storage_error'); return; }
    const changes = Object.fromEntries(changed.map((id) => [id, draft[id] === null ? null : effectiveDraft(id)]));
    setIntent({ id: operation_id, phase: 'submitted' });
    updateDraft({});
    setNotice(null);
    void run(async (signal) => {
      // Closing the view stops UI updates and reads. The submitted POST has its own lifetime.
      const result = await exchange<Outcome>(context, '', undefined, {
        operation_id, revision: snapshot.revision, changes, confirmed: true, confirm_session_revocation: revokes,
      });
      await accept(result, signal, draft);
    }, 'unknown');
  }

  function reset(idsToReset: PolicyId[]) {
    const next = { ...draft };
    for (const id of idsToReset) {
      if (snapshot!.effective[id].source === 'override') next[id] = null;
      else delete next[id];
    }
    updateDraft(next);
  }

  return (
    <section className="settings-category security-category" aria-labelledby="security">
      <div className="category-heading"><h2 id="security" tabIndex={-1}>{labels.security}</h2></div>
      {notice && <p className={notice === 'applied' ? 'notice success' : 'notice error'}
        role={notice === 'applied' ? 'status' : 'alert'}>{labels.notices[notice]}</p>}
      {busy && <p role="status">{intent?.phase === 'submitted' ? labels.submitting : intent ? labels.resolving : labels.loading}</p>}
      {intent?.phase === 'unknown' && !busy && <div className="security-actions">
        <button type="button" disabled={readOnly} onClick={() => resolve(intent.id)}>{labels.checkOutcome}</button>
        {notice === 'unknown' && <button type="button" disabled={readOnly} onClick={() => {
          if (window.confirm(labels.dismissUnknown)) {
            forgetIntent();
            updateDraft({});
            setSnapshot(null);
            void run(read, 'read_error');
          }
        }}>{labels.reviewCurrent}</button>}
      </div>}
      {!snapshot && !intent && !busy && (
        <button type="button" disabled={readOnly} onClick={() => void run(read, 'read_error')}>{copy.settingsRetry}</button>
      )}
      {snapshot && !groups.length && <p role="status">{copy.settingsNoResults}</p>}
      {groups.length > 0 && <div className="security-groups">
        {groups.map((group) => {
          const groupIds = ids.filter((id) => snapshot!.catalog[id].group === group);
          return (
            <section className="security-group" key={group} aria-labelledby={`policy-group-${group}`}>
              <div className="category-heading">
                <h3 id={`policy-group-${group}`}>{labels.groups[group]}</h3>
                <button type="button" disabled={disabled || !groupIds.some((id) =>
                  draft[id] !== null && (draft[id] !== undefined || snapshot!.effective[id].source === 'override'))}
                  onClick={() => reset(groupIds)}>{copy.resetCategory}</button>
              </div>
              {matches.filter((id) => groupIds.includes(id)).map((id) => {
                const definition = snapshot!.catalog[id];
                const effective = snapshot!.effective[id];
                const [title, description] = labels.fields[id];
                const unit = labels.units[definition.unit];
                const source = effective.source === 'default' ? copy.settingsDefault : labels.override;
                return (
                  <div className="setting-row" key={id}>
                    <div>
                      <label htmlFor={`policy-${id}`}>{title}</label>
                      <p className="description" id={`policy-description-${id}`}>{description}</p>
                    </div>
                    <input className="setting-value" id={`policy-${id}`} type="number" step={1}
                      min={definition.minimum} max={definition.maximum} disabled={disabled}
                      value={draft[id] === null ? definition.default : draft[id] ?? effective.value}
                      aria-describedby={`policy-description-${id} policy-source-${id}`}
                      onChange={(event) => updateDraft({ ...draft, [id]: event.target.value })} />
                    <div className="description setting-source" id={`policy-source-${id}`}>
                      <div>{definition.minimum}–{definition.maximum} {unit}</div>
                      <div>{labels.effective} {effective.value} {unit}</div>
                      <div>{source}{draft[id] !== undefined && ` · ${labels.draft}`}</div>
                    </div>
                    <button type="button" aria-label={copy.resetSetting(title)}
                      disabled={disabled || draft[id] === null || (effective.source === 'default' && draft[id] === undefined)}
                      onClick={() => reset([id])}>{copy.reset}</button>
                  </div>
                );
              })}
            </section>
          );
        })}
      </div>}
      {changed.length > 0 && <div className="security-actions">
        <button type="button" disabled={disabled} onClick={apply}>{labels.apply}</button>
        <button type="button" disabled={disabled} onClick={() => updateDraft({})}>{copy.cancel}</button>
      </div>}
    </section>
  );
}
