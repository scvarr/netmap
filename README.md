# NetMap G2

R01-00 поднимает чистое основание NetMap. Страница на React/TypeScript/Vite
показывает готовность FastAPI и PostgreSQL. Интерфейс открывается на русском,
английский доступен через переключатель языка.

## Запуск

В корне checkout с запущенным Docker:

```powershell
docker compose -p netmap-g2 up --build --wait
docker compose -p netmap-g2 ps
```

- [Frontend](http://localhost:5174) обслуживает Nginx и обращается к `/api/health`.
- [Backend](http://localhost:8001/health) проверяет соединение с PostgreSQL.
  При недоступной БД возвращает HTTP 503.
- PostgreSQL доступен внутри Compose и хранит данные в `netmap-g2_postgres_data`.

Команда запуска выполняет `alembic upgrade head` перед Uvicorn. Начальная
ревизия `g2_0001` регистрирует историю G2. Пока в БД есть только
`alembic_version`. После применения ревизии изменения схемы оформляются
новыми forward migrations.

Архивный G1 сохранён на коммите `568cc686542febe6d2a67b551f17fa6b3d9bdbff`
в ветке `archive/g1-current`. Его Compose-проект `netmap` и том
`netmap_postgres_data` принадлежат архивному экземпляру. G2 использует
собственные сеть, том и порты. Совместимость с UI, API и схемой G1, а также
перенос данных G1 исключены из R01-00.
[Архив](docs/ARCHIVE.md#исполняемый-архив-g1).

## Проверки R01-00

Backend-тесты запускаются в отдельном контейнере без сети:

```powershell
docker build --target test -t netmap-g2-foundation-test .
docker run --rm --network none netmap-g2-foundation-test
```

Для проверки миграций на запущенном G2:

```powershell
docker compose -p netmap-g2 exec -T backend alembic heads
docker compose -p netmap-g2 exec -T backend alembic current
docker compose -p netmap-g2 exec -T backend alembic check
docker compose -p netmap-g2 exec -T db psql -U netmap_g2 -d netmap_g2 -c '\dt'
docker compose -p netmap-g2 stop
docker compose -p netmap-g2 up --wait
```

Запустите браузерные проверки против работающего G2:

```powershell
npm --prefix frontend ci
npm --prefix frontend exec -- playwright install chromium
npm --prefix frontend test
```

[Состояние проекта](docs/PROJECT_STATE.md) · [Архитектура](docs/ARCHITECTURE.md) ·
[Контракты G2](docs/README.md) · [Регрессии G1](docs/acceptance/G1_REGRESSIONS.md).
