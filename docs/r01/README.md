# R01 — текущий этап G2

**2026-12-05 · R01-03B — [системные политики аутентификации](03b-auth-policies.md): ACCEPTED CONTRACT, рабочая ветка ещё не создана.** Main: `96a33ea53d3cdc96778d275f08516dc4093426b3`. HEAD всегда проверить заново.

## Состояние

| Milestone | Статус | Итоговый SHA / контракт |
| --- | --- | --- |
| R01-00 Clean Foundation | CLOSED/ACCEPTED | [e3bacab8eca5](https://github.com/scvarr/netmap/commit/e3bacab8eca55eaa4ca95af42d1411e909871389) |
| R01-01 Local Auth | CLOSED/ACCEPTED | [a37d219282b2](https://github.com/scvarr/netmap/commit/a37d219282b276f64df5e3ef28b6f168fe556948), [контракт и ревью](01-local-auth.md) |
| R01-02 Start Center | CLOSED/ACCEPTED | [c37878adcdf1](https://github.com/scvarr/netmap/commit/c37878adcdf15c24d1d639324f9b9923fd88e5a3), [контракт и ревью](02-start-center.md) |
| R01-03A User Settings | CLOSED/ACCEPTED | [09a0fd68551d](https://github.com/scvarr/netmap/commit/09a0fd68551d34d5a01861c67823f1dbf129e7ee), [контракт и ревью](03-settings.md) |
| R01-UX-01 | CLOSED/ACCEPTED | [96a33ea53d3c](https://github.com/scvarr/netmap/commit/96a33ea53d3cdc96778d275f08516dc4093426b3), [контракт и ревью](ux-01-desktop-foundation.md) |
| R01-03B | ACCEPTED CONTRACT | [контракт](03b-auth-policies.md) |

Merge/push завершённых milestones подтверждены. Удаление удалённой ветки R01-UX-01 подтверждено 2026-12-05; локальное состояние и остановка временного Compose отдельно не проверены. Ручная оценка UX Foundation положительная, визуальные детали могут уточняться с появлением реальных инженерных поверхностей. GitNexus итог R01-UX-01 CRITICAL (127 потоков, часть связей неполная); независимое ревью diff и тестов выполнено, локальные проверки по отчёту агента. Проверить status индекса перед новым срезом. T-04 ACCEPTED, T-05 OPEN, T-57 PARTIAL, G2 OPEN.

## Стратегия и окружения

G2 — чистая реализация с выборочным переиспользованием пригодной семантики, алгоритмов и регрессионных гарантий G1. Не возвращать legacy runtime или переходные адаптеры. Предметные контракты G2 и TECH-01 сохраняются; перенос реальных данных G1 при необходимости — отдельная задача.

- G2: `E:\Projects\netmap`, Compose project `netmap-g2`, frontend 5174, backend 8001, отдельный том `netmap-g2_postgres_data`. Alembic head `g2_0004` (в репозитории; штатное применение проверять при необходимости). .env и пароль существующего администратора не менять, том не удалять. Не переинициализировать.
- G1: [archive/g1-current](https://github.com/scvarr/netmap/tree/568cc686542febe6d2a67b551f17fa6b3d9bdbff), checkout `E:\Projects\netmap-g1`, Compose project `netmap`, том `netmap_postgres_data`, frontend 5173, backend 8000. Только эталон, не изменять/останавливать/очищать.
- `lab/tech-01`: `c4b69c70255dd4b0cb9413cbb852471ffff629ec`, не merge. Неотслеживаемый локальный lab/ существовал до milestones, не удалять без согласования.
- [Предыдущая подробная редакция индекса](https://github.com/scvarr/netmap/blob/3eeac9e5b4d2510e24ddab72236fd24bb34c6c4d/docs/r01/README.md) сохраняет историю, отчёты и исходные решения. [TECH-01](../tech-01/README.md), [декомпозиция G2](../g2-decomposition/README.md).

## Следующее действие

Пользователь согласовал контракт R01-03B: все девять политик, диапазоны, правила вступления в силу, отдельное полномочие, атомарное применение/аудит и единый источник эксплуатационных параметров. Создать `feat/r01-03b-auth-policies` от main, после подтверждения — короткий operational prompt (Sol 6.2 / Medium / new, если нет конкретного основания изменить effort). Не расширять до Workspace, управления ролями и будущих политик. FIELD_NOTES не расширяется.
