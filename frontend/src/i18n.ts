const ru = {
  language: 'Язык',
  connection: 'Подключение к серверу',
  checking: 'Проверяем подключение…',
  ok: 'Сервер и база данных готовы',
  unavailable: 'Сервер или база данных недоступны',
  retry: 'Проверить снова',
};

type Messages = Record<keyof typeof ru, string>;
export type Locale = 'ru' | 'en';

export const messages: Record<Locale, Messages> = {
  ru,
  en: {
    language: 'Language',
    connection: 'Server connection',
    checking: 'Checking connection…',
    ok: 'Server and database are ready',
    unavailable: 'Server or database is unavailable',
    retry: 'Check again',
  },
};
