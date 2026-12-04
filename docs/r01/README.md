# R01 — текущий этап G2

**2026-12-04 · R01-00 IN PROGRESS (по подтверждению пользователя; удалённая milestone-ветка пока не опубликована).** База main: `568cc686542febe6d2a67b551f17fa6b3d9bdbff`. HEAD всегда проверить заново.

## Согласованное изменение стратегии

G2 — чистая реализация с выборочным переиспользованием пригодной семантики, алгоритмов и регрессионных гарантий G1, не постепенная модернизация CURRENT. Ненужные G2 код, модели, маршруты, UI, зависимости и obsolete тесты удалять; не оставлять отключённый legacy runtime, обходы или переходные адаптеры. Предметные контракты G2 и принятый TECH-01 сохраняются. Исторический DEC — ориентир; переход существующей схемы не является обязательным этапом. Перенос реальных данных при необходимости — отдельная согласованная задача, без потери данных G1.

- [archive/g1-current](https://github.com/scvarr/netmap/tree/568cc686542febe6d2a67b551f17fa6b3d9bdbff) подтверждена на SHA базы; отдельный checkout `E:\Projects\netmap-g1`, Compose project `netmap`, том `netmap_postgres_data`, frontend 5173, backend 8000. По выводу пользователя три контейнера healthy; содержимое БД не проверено. Архивный checkout и окружение не изменять/останавливать/очищать. Старые тестовые проекты остановлены по выводу пользователя.
- G2: `E:\Projects\netmap`, Compose project `netmap-g2`, независимый том, frontend 5174, backend 8001. Три штатных контейнера db/backend/frontend. Новая исходная ревизия Alembic из нужных моделей, не механический squash устаревшей схемы; дальнейшие forward migrations неизменяемы. Старые миграции сохранены в архиве. Не выполнять миграцию G1 in-place.
- `lab/tech-01` сохраняется на `c4b69c70255dd4b0cb9413cbb852471ffff629ec`, не merge. T-04 ACCEPTED, T-05 OPEN, G2 OPEN.

## Активный milestone

R01-00 Clean Foundation, ветка `feat/r01-00-clean-foundation` создана по сообщению пользователя; operational prompt выдан. Sol 6.2 / Medium / новая session. Новый минимальный React/TS/Vite + RU/EN i18n, FastAPI + PostgreSQL/Alembic + Nginx, чистый health/read path, отдельная БД. Удаление obsolete runtime, адресные тесты, актуализация AGENTS.md и нормативных документов в milestone. Без auth/RBAC/Workspace, предметных операций, Canvas и Workbench. G1 неприкосновенен; G2 оставить работающим для ручной приёмки. До merge — внешний review полного diff, GitNexus и проверок, одновременный запуск обоих экземпляров; после merge проверить main и актуализировать этот индекс. Не считать IMPLEMENTED/ACCEPTED без отчёта и ревью.

Следующие границы предварительные: R01-01 локальная auth/bootstrap/сессии/аудит с минимальным групповым назначением и экраном входа; затем полномочия, Workspace и предметные потребители. Перед каждым срезом читать актуальные контракты и код. Не повторять DEC и TECH-01; не возвращать legacy ради прежних E2E. [DEC-02](../g2-decomposition/02-engineering-foundation.md), [DEC-06](../g2-decomposition/06-linear-roadmap-part-01.md), [история TECH-01](../tech-01/README.md). FIELD_NOTES без изменений.
