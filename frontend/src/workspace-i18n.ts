import type { Locale } from './i18n';

const ru = {
  networks: 'Сети', application: 'Приложение', contexts: 'Рабочие контексты',
  commands: 'Команды сети', map: 'Общая карта', properties: 'Свойства сети',
  name: 'Название', description: 'Описание', optionalDescription: 'Описание (необязательно)',
  search: 'Поиск сети по названию', create: 'Создать сеть', edit: 'Изменить свойства',
  action: 'Действия', empty: 'Нет доступных сетей по этому запросу.', emptyMap: 'В сети пока нет объектов.',
  close: (label: string) => 'Закрыть «' + label + '»',
  loading: 'Загрузка…', cancel: 'Отмена', discard: 'Отменить правки',
  discardPrompt: 'Отменить неприменённые изменения сети?',
  apply: 'Применить', creating: 'Применение…', retry: 'Повторить чтение', check: 'Проверить исход',
  stopTracking: 'Прекратить проверку',
  stopTrackingPrompt: 'Прекратить проверку? Изменение могло быть применено. Проверьте текущие данные сети.',
  dismiss: 'Закрыть сообщение', applied: 'Изменение сети применено.',
  unavailable: 'Не удалось прочитать данные сети.',
  workspace_unavailable: 'Запрошенная сеть недоступна.',
  workspace_create_denied: 'Создание сетей недоступно.',
  unknown: 'Исход изменения пока неизвестен. Проверьте прежнее намерение.',
  appliedRefreshFailed: 'Изменение сети применено. Не удалось обновить данные.',
  revision_conflict: 'Свойства сети уже изменились. Проверьте текущие значения перед повторным применением.',
  intent_conflict: 'Идентификатор уже использован для другого намерения.',
  invalid_request: 'Проверьте название и описание.',
};

const en: typeof ru = {
  networks: 'Networks', application: 'Application', contexts: 'Work contexts',
  commands: 'Network commands', map: 'General map', properties: 'Network properties',
  name: 'Name', description: 'Description', optionalDescription: 'Description (optional)',
  search: 'Search networks by name', create: 'Create network', edit: 'Edit properties',
  action: 'Actions', empty: 'No accessible networks match this search.', emptyMap: 'This network has no objects yet.',
  close: (label) => 'Close “' + label + '”',
  loading: 'Loading…', cancel: 'Cancel', discard: 'Discard changes',
  discardPrompt: 'Discard the network changes you haven’t applied?',
  apply: 'Apply', creating: 'Applying…', retry: 'Retry reading', check: 'Check outcome',
  stopTracking: 'Stop checking',
  stopTrackingPrompt: 'Stop checking? The change may already have been applied. Check the current network data.',
  dismiss: 'Dismiss message', applied: 'Network change applied.',
  unavailable: 'The network data could not be loaded.',
  workspace_unavailable: 'The requested network is unavailable.',
  workspace_create_denied: 'Network creation is unavailable.',
  unknown: 'The outcome is still unknown. Check the original intent.',
  appliedRefreshFailed: 'Network change applied. The data could not be refreshed.',
  revision_conflict: 'Network properties have changed. Check the current values before applying again.',
  intent_conflict: 'This ID is already in use for a different intent.',
  invalid_request: 'Check the name and description.',
};

export const workspaceMessages: Record<Locale, typeof ru> = { ru, en };
export type WorkspaceCopy = typeof ru;
