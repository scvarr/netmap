# R01 — текущий этап G2

**2026-12-05 · R01-UX-01 — [компактное десктопное визуальное основание](ux-01-desktop-foundation.md): ACCEPTED CONTRACT, ветка создана, контракт уточнён (пустой старт, минимальные вкладки).** Main: `09a0fd68551d34d5a01861c67823f1dbf129e7ee`. HEAD всегда проверить заново.

## Состояние

| Milestone | Статус | Итоговый SHA / контракт |
| --- | --- | --- |
| R01-00 Clean Foundation | CLOSED/ACCEPTED | [e3bacab8eca5](https://github.com/scvarr/netmap/commit/e3bacab8eca55eaa4ca95af42d1411e909871389) |
| R01-01 Local Auth | CLOSED/ACCEPTED | [a37d219282b2](https://github.com/scvarr/netmap/commit/a37d219282b276f64df5e3ef28b6f168fe556948), [контракт и ревью](01-local-auth.md) |
| R01-02 Start Center | CLOSED/ACCEPTED | [c37878adcdf1](https://github.com/scvarr/netmap/commit/c37878adcdf15c24d1d639324f9b9923fd88e5a3), [контракт и ревью](02-start-center.md) |
| R01-03A User Settings | CLOSED/ACCEPTED | [09a0fd68551d](https://github.com/scvarr/netmap/commit/09a0fd68551d34d5a01861c67823f1dbf129e7ee), [контракт и ревью](03-settings.md) |
| R01-UX-01 | ACCEPTED CONTRACT | [контракт](ux-01-desktop-foundation.md) |
| R01-03B | DEFERRED до R01-UX-01 | Системные политики auth, полномочия, подтверждение, аудит; точные диапазоны и применение ещё согласовать |

Merge/push завершённых milestones подтверждены, их удалённые ветки удалены. Для R01-03A ручная проверка в целом положительная, corrective по миганию принят по ревью и merge, отдельный итоговый ручной чек-лист не передан. GitNexus последний corrective CRITICAL (124 процесса), исходный PARTIAL/UNKNOWN; независимое ревью diff выполнено, тесты по отчёту агента. Актуальность индекса на итоговом main отдельно не подтверждена; проверить status перед новым срезом. T-04 ACCEPTED, T-05 OPEN, T-57 PARTIAL, G2 OPEN.

## Стратегия и окружения

G2 — чистая реализация с выборочным переиспользованием пригодной семантики, алгоритмов и регрессионных гарантий G1. Не возвращать legacy runtime или переходные адаптеры. Предметные контракты G2 и TECH-01 сохраняются; перенос реальных данных G1 при необходимости — отдельная задача.

- G2: `E:\Projects\netmap`, Compose project `netmap-g2`, frontend 5174, backend 8001, отдельный том `netmap-g2_postgres_data`. Alembic head `g2_0004` (в репозитории; штатное применение проверять при необходимости). .env и пароль существующего администратора не менять, том не удалять. Не переинициализировать.
- G1: [archive/g1-current](https://github.com/scvarr/netmap/tree/568cc686542febe6d2a67b551f17fa6b3d9bdbff), checkout `E:\Projects\netmap-g1`, Compose project `netmap`, том `netmap_postgres_data`, frontend 5173, backend 8000. Только эталон, не изменять/останавливать/очищать.
- `lab/tech-01`: `c4b69c70255dd4b0cb9413cbb852471ffff629ec`, не merge. Неотслеживаемый локальный lab/ существовал до milestones, не удалять без согласования.
- [Предыдущая подробная редакция индекса](https://github.com/scvarr/netmap/blob/3eeac9e5b4d2510e24ddab72236fd24bb34c6c4d/docs/r01/README.md) сохраняет историю, отчёты и исходные решения. [TECH-01](../tech-01/README.md), [декомпозиция G2](../g2-decomposition/README.md).

## Следующее действие

Новый ChatGPT-чат: проверить HEAD и прочитать AGENTS.md в main, рабочий контракт координатора, workflow, FIELD_NOTES и принятый контракт R01-UX-01. Прочитать актуальные main docs/UX_IA_CONTRACT.md, docs/contracts/06-workbench.md §1–2, docs/contracts/11-settings-reset.md §1–2, актуальный CSS и каркас клиента в нужном объёме. Не начинать новый аудит всей системы. HEAD и указанные документы сверены; пользователь создал `feat/r01-ux-01-desktop-foundation` и согласовал уточнённый контракт: пустой старт без карточек и дублей, настройки как первая рабочая вкладка, меню «Окна». Следующее действие — короткий operational prompt (Sol 6.2 / Medium / new). Ручная приёмка реального UI обязательна; только адресные тесты, не дублировать ручную проверку. R01-03B после merge UX Foundation.

FIELD_NOTES без изменений: UX Foundation — согласованная отдельная задача, не расширение текущего функционального milestone.
