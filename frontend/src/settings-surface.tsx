import { useState } from 'react';
import type { Copy, Locale, Theme } from './i18n';
import { pendingPolicyIntent, SecuritySettings, type SecurityAccess } from './security-settings';
import { securityMessages } from './security-i18n';
import type { SettingDefinition, UserSettings } from './user-settings';

export function preferenceLabel(copy: Copy, value: Locale | Theme) {
  if (value === 'ru') return 'Русский';
  if (value === 'en') return 'English';
  return copy[value];
}

export function PreferenceOptions({ values, copy }: { values: readonly (Locale | Theme)[]; copy: Copy }) {
  return values.map((value) => (
    <option key={value} value={value} lang={value === 'ru' || value === 'en' ? value : undefined}>
      {preferenceLabel(copy, value)}
    </option>
  ));
}

export function SettingsFeedback({ settings, copy }: { settings: UserSettings; copy: Copy }) {
  const state = settings.state;
  if (!state) return null;
  return (
    <>
      {state.notice && <p className="notice error" role="alert">{copy[state.notice]}</p>}
      {state.readFailed && <p className="notice error" role="alert">{copy.settingsUnavailable}</p>}
      {(state.reading || state.saving) && (
        <p role="status">{state.reading ? copy.settingsLoading : copy.settingsSaving}</p>
      )}
      {!state.reading && !state.saving && (state.readFailed || state.notice === 'settingsUnknown') && (
        <button type="button" onClick={settings.retry}>{copy.settingsRetry}</button>
      )}
    </>
  );
}

function SettingRow({ definition, copy, settings, readOnly }: {
  definition: SettingDefinition; copy: Copy; settings: UserSettings; readOnly: boolean;
}) {
  const state = settings.state!;
  const effective = state.effective.find(({ id }) => id === definition.id)!;
  const disabled = readOnly || state.reading || state.readFailed;
  const inputId = `setting-${definition.id}`;

  function setValue(value: string) {
    if (definition.id === 'ui.locale' && definition.values.includes(value as Locale)) {
      settings.change({ operation: 'set', id: definition.id, value: value as Locale });
    } else if (definition.id === 'ui.theme' && definition.values.includes(value as Theme)) {
      settings.change({ operation: 'set', id: definition.id, value: value as Theme });
    }
  }

  return (
    <div className="setting-row">
      <div>
        <label htmlFor={inputId}>{copy[definition.title_key]}</label>
        <p className="description" id={`${inputId}-description`}>{copy[definition.description_key]}</p>
      </div>
      <select className="setting-value" id={inputId} value={effective.value} disabled={disabled}
        aria-describedby={`${inputId}-description ${inputId}-source`}
        onChange={(event) => setValue(event.target.value)}>
        <PreferenceOptions values={definition.values} copy={copy} />
      </select>
      <span className="description setting-source" id={`${inputId}-source`}>
        {effective.pending ? copy.settingsPending
          : effective.source === 'default' ? copy.settingsDefault : copy.settingsOverride}
      </span>
      <button type="button" disabled={disabled || effective.source === 'default'}
        aria-label={copy.resetSetting(copy[definition.title_key])}
        onClick={() => settings.change({ operation: 'reset', id: definition.id })}>{copy.reset}</button>
    </div>
  );
}

export function SettingsSurface({ settings, copy, locale, readOnly, security }: {
  settings: UserSettings; copy: Copy; locale: Locale; readOnly: boolean; security?: SecurityAccess;
}) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState(() => security && pendingPolicyIntent(security.login) ? 'security' : 'appearance');
  const atSecurity = Boolean(security && category === 'security');
  const labels = securityMessages[locale];
  const state = settings.state;
  const normalized = query.trim().toLocaleLowerCase(locale);
  const definitions = state?.catalog.filter((definition) =>
    [copy[definition.title_key], copy[definition.description_key]]
      .some((text) => text.toLocaleLowerCase(locale).includes(normalized))) ?? [];

  return (
    <div className="settings-layout">
      <aside className="settings-sidebar" aria-labelledby="settings-scope">
        <h2 id="settings-scope">{copy.settingsUser}</h2>
        <label className="sr-only" htmlFor="settings-search">{copy.settingsSearch}</label>
        <input id="settings-search" type="search" value={query} placeholder={copy.settingsSearch}
          onChange={(event) => setQuery(event.target.value)} />
        <a className="command" href="#appearance" aria-current={atSecurity ? undefined : 'location'}
          onClick={() => setCategory('appearance')}>{copy.appearance}</a>
        {security && <>
          <h2>{labels.application}</h2>
          <a className="command" href="#security" aria-current={atSecurity ? 'location' : undefined}
            onClick={() => setCategory('security')}>{labels.security}</a>
        </>}
      </aside>
      <section className="settings-category" aria-labelledby="appearance" hidden={atSecurity}>
        <div className="category-heading">
          <h2 id="appearance" tabIndex={-1}>{copy.appearance}</h2>
          <button type="button" disabled={readOnly || state?.reading || state?.readFailed ||
              !state?.effective.some(({ source }) => source === 'override')}
            onClick={() => settings.change({ operation: 'reset_category', category: 'appearance' })}>
            {copy.resetCategory}
          </button>
        </div>
        <SettingsFeedback settings={settings} copy={copy} />
        {definitions.map((definition) =>
          <SettingRow key={definition.id} definition={definition} copy={copy} settings={settings} readOnly={readOnly} />)}
        {!!state?.catalog.length && definitions.length === 0 && <p role="status">{copy.settingsNoResults}</p>}
      </section>
      {security && <div className="security-pane" hidden={!atSecurity}>
        <SecuritySettings access={security} copy={copy} locale={locale} query={normalized} readOnly={readOnly} />
      </div>}
    </div>
  );
}
