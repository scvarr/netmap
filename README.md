# NetMap G2

R01-03A добавляет персональные настройки внешнего вида в общий каркас
R01-02 поверх локального входа R01-01. Поддерживаются RU и EN,
светлая, тёмная и системная темы. PostgreSQL, FastAPI и Nginx запускаются
в Docker Compose. [Контракт локального доступа](docs/contracts/02-workspace-access.md#локальная-аутентификация-r01-01).

## Маршруты интерфейса

| URL | Поверхность |
| --- | --- |
| `/login` | Локальный вход. |
| `/password` | Обязательная или добровольная смена пароля в зависимости от серверного состояния. |
| `/start` | Стартовый центр с настройками и действием смены пароля. |
| `/settings` | Личные настройки с поиском, источниками значений и сбросом. |

`/` открывает вход, обязательную смену или стартовый центр по результату
проверки сессии. Сервер проверяет полноценную сессию и `app.access` перед
допуском к стартовому центру. Выход доступен из меню пользователя.
[Контракт каркаса](docs/UX_IA_CONTRACT.md#current--реализовано).
[Контракт личных настроек](docs/contracts/11-settings-reset.md#r01-03a-личные-настройки).

## Конфигурация

Скопируйте `.env.example` в `.env` в корне checkout и заполните
`POSTGRES_DB`, `POSTGRES_USER` и `POSTGRES_PASSWORD`. Для уже существующего
`netmap-g2_postgres_data` укажите действующие имя БД, роль и пароль PostgreSQL.
Переменные инициализации PostgreSQL действуют на пустой каталог данных.
NetMap не меняет реквизиты существующей БД. Несовпадающие реквизиты приведут
к отказу подключения. Секреты с символом `$` указывайте в одинарных кавычках
по синтаксису Compose. Защитите доступ к `.env`.

На первом запуске задайте `NETMAP_ADMIN_LOGIN` и `NETMAP_ADMIN_PASSWORD`.
Логин содержит 1–64 ASCII-символа, начинается с латинской буквы или цифры,
допускает далее `.`, `_`, `@`, `-`. Регистр логина не учитывается.
Начальный пароль содержит 12–128 символов. Выберите частный уникальный пароль
или парольную фразу. При ошибке конфигурации bootstrap прерывается.
Последующие запуски сохраняют существующего администратора, его пароль,
статус обязательной смены и назначения независимо от этих двух переменных.
После bootstrap начальный секрет можно убрать из `.env` до следующего
явного сброса.

### Локальная разработка

Установите `NETMAP_LOCAL_HTTP=1` и `NETMAP_PUBLIC_ORIGIN=http://localhost:5174`.

```bat
docker compose -p netmap-g2 up --build --wait
docker compose -p netmap-g2 ps
```

Откройте [http://localhost:5174](http://localhost:5174). Указанный origin
должен совпадать со схемой, хостом и портом браузера. Вместо `localhost`
можно явно выбрать `127.0.0.1` в настройке и URL. Хостовые порты привязаны
к loopback. Backend readiness доступен по `http://localhost:8001/health`.
Опциональные `NETMAP_FRONTEND_PORT` и `NETMAP_BACKEND_PORT` предназначены
для отдельных экземпляров.

### Рабочее развёртывание

Используйте Docker Compose с поддержкой `!override` (2.24.4+).
Установите `NETMAP_LOCAL_HTTP=0`, `NETMAP_PUBLIC_ORIGIN=https://<домен>`
и `NETMAP_TLS_DIR` с сертификатом `fullchain.pem` и ключом `privkey.pem`.
Сертификат должен быть действителен для хоста из origin. По умолчанию HTTPS
доступен на порту 443. Для другого адреса/порта укажите
`NETMAP_TLS_BIND`/`NETMAP_TLS_PORT` и включите нестандартный порт в origin.

```bat
docker compose -p netmap-g2 -f compose.yaml -f compose.tls.yaml up --build --wait
docker compose -p netmap-g2 -f compose.yaml -f compose.tls.yaml ps
```

Nginx завершает TLS и устанавливает служебные заголовки транспорта и IP
по фактическому соединению. В рабочем режиме наружу опубликован только
HTTPS-порт Nginx. На сеть backend допускайте только доверенные сервисы.
PostgreSQL не публикуется на хост.

Запуск применяет `alembic upgrade head`, затем выполняет bootstrap до
запуска Uvicorn. `g2_0001` остаётся начальной ревизией. Forward-ревизия
`g2_0002` добавляет локальную идентичность, персональную группу,
роли приложения и групповые назначения, сессии, ограничение входа,
аудит и записи подтверждённых сбросов. Ревизия `g2_0003` добавляет счётчик
и срок ограничения проверки текущего пароля. `g2_0004` добавляет ревизию
личных настроек к аккаунту и таблицу явных переопределений. `g2_0005`
добавляет системные политики, правила начатых окон ограничений и назначение
нового полномочия первоначальному администратору. Том штатного G2 сохраняется.
Архивный G1 работает в отдельном проекте `netmap`.
[Исполняемый архив G1](docs/ARCHIVE.md#исполняемый-архив-g1).

## HTTP API

Браузер работает с API через Nginx. Запросы к `/api/auth/*` не кэшируются.
Для POST требуются точный `Origin` и заголовок `X-NetMap-CSRF: 1`.
Сам токен приходит только в HttpOnly cookie с `SameSite=Strict`
и атрибутом `Secure` в HTTPS-режиме.

| Метод и путь | Ввод и результат |
| --- | --- |
| `GET /api/health` | Readiness PostgreSQL. HTTP 200 или 503. |
| `GET /api/auth/session` | Состояние `anonymous`, `password_change_required` или `authenticated`, имя при наличии сессии и границы длины пароля. |
| `POST /api/auth/login` | JSON `login` и `password`. Устанавливает cookie. Единый 401 при неверных реквизитах, 429 с `Retry-After` при ограничении. |
| `POST /api/auth/password` | JSON `current_password` и `new_password`. Аннулирует предыдущие сессии и возвращает полноценную сессию. При ограничении проверки текущего пароля возвращает 429 с `Retry-After`. |
| `GET /api/auth/protected` | Полноценная сессия и актуальное право `app.access` требуются на сервере. HTTP 401 при отсутствии сессии, 403 при запрете. |
| `POST /api/auth/logout` | Завершает текущую сессию, очищает cookie. HTTP 204. |

Политики локальной аутентификации меняются во вкладке «Настройки»,
«Приложение / Безопасность», при праве `app.auth_policy.manage`.
Каталог задаёт умолчания, диапазоны и единицы. Изменения и сбросы
применяются подтверждённым набором без перезапуска. Изменение эффективных
сроков сессии требует повторного входа. Лимиты входа и проверки пароля
сохраняют правила начатых окон. Для паролей используется Argon2id,
для хранения токенов — SHA-256.
При потере ответа после смены пароля повторная проверка читает состояние
сессии. Если смену подтвердить не удалось, интерфейс предлагает ручной вход.
[Политика и границы авторизации](docs/contracts/02-workspace-access.md#локальная-аутентификация-r01-01).

## Сброс пароля первоначального администратора

Требуется доступ к Docker на сервере. Запишите новый частный начальный пароль
в `NETMAP_ADMIN_PASSWORD` файла `.env`. В рабочем развёртывании добавьте
`-f compose.yaml -f compose.tls.yaml` сразу после `-p netmap-g2` во всех
трёх вызовах Docker Compose. Подготовьте намерение в Windows `cmd.exe`.

```bat
set "NETMAP_RESET_ID="
for /f "delims=" %I in ('docker compose -p netmap-g2 run --rm --no-deps backend python -m app.auth_admin prepare-reset') do @set "NETMAP_RESET_ID=%I"
echo %NETMAP_RESET_ID%
```

Сохраните выведенный UUID и подтвердите сброс. В новом окне `cmd.exe`
восстановите переменную командой `set "NETMAP_RESET_ID=ваш-uuid"`.

```bat
docker compose -p netmap-g2 run --rm --no-deps backend python -m app.auth_admin reset-admin-password "%NETMAP_RESET_ID%"
docker compose -p netmap-g2 run --rm --no-deps backend python -m app.auth_admin reset-status "%NETMAP_RESET_ID%"
```

Срок подтверждения определяется политикой `reset_confirmation` на момент
подготовки. Контроль начального секрета из окружения действует независимо
от требований к длине обычного нового пароля. Подтверждение применяет пароль,
зафиксированный при подготовке, отзывает все сессии первоначального
администратора, требует сменить пароль и атомарно записывает событие аудита.
При потере ответа запросите `reset-status` с тем же UUID. `applied` означает
успех, `pending` позволяет подтвердить прежнее намерение, `expired`
и `unknown` требуют выяснить причину перед подготовкой нового намерения.
Повтор с UUID применённого сброса возвращает `applied` без новой записи.
[Контракт однократности](docs/contracts/08-transactions.md#сброс-пароля-r01-01).

## Проверки R01-01

Для интеграционных проверок используйте новый Compose-проект с отдельным
файлом окружения и пустым томом. Укажите `POSTGRES_DB=netmap_auth_test`,
выберите отдельные роль, секреты и тестовый логин, задайте
`NETMAP_LOCAL_HTTP=1`, `NETMAP_PUBLIC_ORIGIN=http://localhost:15174`,
`NETMAP_FRONTEND_PORT=15174` и `NETMAP_BACKEND_PORT=18001`.
Задайте в `cmd.exe` переменную `NETMAP_TEST_ENV_FILE` с абсолютным путём к этому файлу.
На чистом проекте сначала поднимите только БД.

```bat
set "NETMAP_TEST_ENV_FILE=C:\NetMap-Tests\r01-01.env"
docker compose --env-file "%NETMAP_TEST_ENV_FILE%" -p netmap-r01-01-db up --wait db
docker build --target test -t netmap-r01-01-test .
docker run --rm --network netmap-r01-01-db_default --env-file "%NETMAP_TEST_ENV_FILE%" -e NETMAP_AUTH_INTEGRATION=1 netmap-r01-01-test python -m pytest -q tests/test_health.py tests/test_local_auth.py
docker compose --env-file "%NETMAP_TEST_ENV_FILE%" -p netmap-r01-01-db down --volumes
```

Для `docker run --env-file` используйте отдельное тестовое окружение
с простыми случайными значениями без внешних кавычек, так как Docker CLI
и Compose по-разному разбирают такие кавычки. Браузерная проверка также
использует новый проект и реальное соединение с backend.

```bat
set "NETMAP_TEST_PROJECT=netmap-r01-01-browser"
set "NETMAP_TEST_ORIGIN=http://localhost:15174"
docker compose --env-file "%NETMAP_TEST_ENV_FILE%" -p "%NETMAP_TEST_PROJECT%" up --build --wait
for /f "delims=" %I in ('docker compose --env-file "%NETMAP_TEST_ENV_FILE%" -p "%NETMAP_TEST_PROJECT%" exec -T backend printenv NETMAP_ADMIN_LOGIN') do @set "NETMAP_TEST_ADMIN_LOGIN=%I"
for /f "delims=" %I in ('docker compose --env-file "%NETMAP_TEST_ENV_FILE%" -p "%NETMAP_TEST_PROJECT%" exec -T backend printenv NETMAP_ADMIN_PASSWORD') do @set "NETMAP_TEST_ADMIN_PASSWORD=%I"
npm --prefix frontend ci
npm --prefix frontend exec -- playwright install chromium
npm --prefix frontend test -- local-auth.spec.ts
npm --prefix frontend audit
docker compose --env-file "%NETMAP_TEST_ENV_FILE%" -p "%NETMAP_TEST_PROJECT%" down --volumes
```

Снимки сохраняются в `frontend/test-results`. Команды `down --volumes` выше
относятся только к указанным одноразовым проектам.

## Проверки R01-03A

В отдельном PostgreSQL-проекте из процедуры выше запустите
`tests/test_local_auth.py -k personal_settings` с `NETMAP_AUTH_INTEGRATION=1`.
Процедура включает последовательное обновление схемы G2 и `alembic check`.
Для Chromium используйте отдельный проект с именем, начинающимся на
`netmap-r01-03a-browser-`, тем же тестовым профилем окружения и чистым томом.
Команда `npm --prefix frontend test -- user-settings.spec.ts` создаёт
тестовых пользователей в этом проекте и проверяет настройки на трёх
размерах экрана. По завершении удалите одноразовый проект и его том.

[Состояние проекта](docs/PROJECT_STATE.md) · [Архитектура](docs/ARCHITECTURE.md) ·
[Контракты G2](docs/README.md) · [Регрессии G1](docs/acceptance/G1_REGRESSIONS.md).

## Проверки R01-03B

В одноразовом Compose-проекте из процедуры выше запустите
`tests/test_local_auth.py -k policy` с `NETMAP_AUTH_INTEGRATION=1`.
Сценарии покрывают миграцию, полномочия, конкурентные изменения и выдачу
сессий, отказ аудита, восстановление исхода, сроки и оба механизма ограничений.
Интерфейс использует [контракт R01-03B](docs/contracts/11-settings-reset.md#r01-03b-политики-аутентификации).
