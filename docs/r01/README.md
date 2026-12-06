# R01 — текущий этап G2

**2026-12-06 · R01-04 — CLOSED/ACCEPTED. Локальные пользователи, группы и групповой доступ к приложению реализованы; широкое семейство R01 (DEC-06) ещё OPEN.** Main: `da59a306c47d222e558a656d1e9d578156b2fdb1`. HEAD всегда проверить заново.

## Состояние

| Milestone | Статус | Итоговый SHA / контракт |
| --- | --- | --- |
| R01-00 Clean Foundation | CLOSED/ACCEPTED | [e3bacab8eca5](https://github.com/scvarr/netmap/commit/e3bacab8eca55eaa4ca95af42d1411e909871389) |
| R01-01 Local Auth | CLOSED/ACCEPTED | [a37d219282b2](https://github.com/scvarr/netmap/commit/a37d219282b276f64df5e3ef28b6f168fe556948), [контракт и ревью](01-local-auth.md) |
| R01-02 Start Center | CLOSED/ACCEPTED | [c37878adcdf1](https://github.com/scvarr/netmap/commit/c37878adcdf15c24d1d639324f9b9923fd88e5a3), [контракт и ревью](02-start-center.md) |
| R01-03A User Settings | CLOSED/ACCEPTED | [09a0fd68551d](https://github.com/scvarr/netmap/commit/09a0fd68551d34d5a01861c67823f1dbf129e7ee), [контракт и ревью](03-settings.md) |
| R01-UX-01 | CLOSED/ACCEPTED | [96a33ea53d3c](https://github.com/scvarr/netmap/commit/96a33ea53d3cdc96778d275f08516dc4093426b3), [контракт и ревью](ux-01-desktop-foundation.md) |
| R01-03B | CLOSED/ACCEPTED | [792088dc8627](https://github.com/scvarr/netmap/commit/792088dc8627f86e47f1d04a3042a206c23635cb), [контракт и ревью](03b-auth-policies.md) |
| R01-04 | CLOSED/ACCEPTED | [da59a306c47d](https://github.com/scvarr/netmap/commit/da59a306c47d222e558a656d1e9d578156b2fdb1) |

Merge/push всех семи функциональных milestones подтверждены. Удалённая ветка R01-03B на момент проверки ещё существует; команды удаления выданы, выполнение не подтверждено. Удаление удалённой ветки R01-UX-01 подтверждено 2026-12-05; локальное состояние и остановка временного Compose отдельно не проверены. Ручная оценка UX Foundation положительная, визуальные детали могут уточняться с появлением реальных инженерных поверхностей. GitNexus итог R01-UX-01 CRITICAL (127 потоков, часть связей неполная); независимое ревью diff и тестов выполнено, локальные проверки по отчёту агента. GitNexus R01-03B: исходный PARTIAL/UNKNOWN, corrective 01 CRITICAL (31 процесс), corrective 02 MEDIUM. Независимое ревью и ручная оценка приняты, локальные тесты по отчётам агента; исходное ограничение графа не считать закрытым. Проверить status индекса перед новым срезом. T-04 ACCEPTED, T-05 OPEN, T-57 PARTIAL, G2 OPEN.

## Стратегия и окружения

G2 — чистая реализация с выборочным переиспользованием пригодной семантики, алгоритмов и регрессионных гарантий G1. Не возвращать legacy runtime или переходные адаптеры. Предметные контракты G2 и TECH-01 сохраняются; перенос реальных данных G1 при необходимости — отдельная задача.

- G2: `E:\Projects\netmap`, Compose project `netmap-g2`, frontend 5174, backend 8001, отдельный том `netmap-g2_postgres_data`. Alembic head `g2_0006` (в репозитории; штатное применение проверять при необходимости). .env и пароль существующего администратора не менять, том не удалять. Не переинициализировать.
- G1: [archive/g1-current](https://github.com/scvarr/netmap/tree/568cc686542febe6d2a67b551f17fa6b3d9bdbff), checkout `E:\Projects\netmap-g1`, Compose project `netmap`, том `netmap_postgres_data`, frontend 5173, backend 8000. Только эталон, не изменять/останавливать/очищать.
- `lab/tech-01`: `c4b69c70255dd4b0cb9413cbb852471ffff629ec`, не merge. Неотслеживаемый локальный lab/ существовал до milestones, не удалять без согласования.
- [Предыдущая подробная редакция индекса](https://github.com/scvarr/netmap/blob/3eeac9e5b4d2510e24ddab72236fd24bb34c6c4d/docs/r01/README.md) сохраняет историю, отчёты и исходные решения. [TECH-01](../tech-01/README.md), [декомпозиция G2](../g2-decomposition/README.md).

## Документационная сверка и следующий срез

**R01-DOCS-01 — CLOSED/ACCEPTED.** Внешнее ревью полного diff и merge/push подтверждены: [bf04e85e3b5f](https://github.com/scvarr/netmap/commit/bf04e85e3b5fd1ee7b55f6448005b88be8eebbe9). Пять Markdown-файлов; T-02/07/08/36/39/40/57 PARTIAL, T-06 DECIDED, открытые обязательства сохранены. 116 ссылок и git diff --check по отчёту агента; изменённые ссылки сверены координатором. Поиск удалённой ветки docs/r01-sync-01 не дал результатов; локальное удаление не проверено. FIELD_NOTES не изменялся (49 записей, FN-063 следующий). Штатная ревизия БД отдельно не подтверждена.

**R01-04 — CLOSED/ACCEPTED.** База `bf04e85e3b5fd1ee7b55f6448005b88be8eebbe9`, реализация [e6f1cc62e6bd](https://github.com/scvarr/netmap/commit/e6f1cc62e6bd271629e657bca75f11f8b15f052f), corrective [4e79a97e3605](https://github.com/scvarr/netmap/commit/4e79a97e36054299d1b3afbbab7155051bb5f7d7), итог [da59a306c47d](https://github.com/scvarr/netmap/commit/da59a306c47d222e558a656d1e9d578156b2fdb1). Merge/push подтверждены. Удаление feat/r01-04-local-users-groups ещё не подтверждено. Единая модель AppGroup/AppGroupMember, персональные и обычные группы, групповой app.access, защищённые отдельные административные разрешения; локальные пользователи с обязательной сменой пароля, отключение отзывает сессии. Новый g2_0006 сохраняет прежние данные. Актуальная авторизация и аудит/исход атомарны, поздние ответы не очищают чужое намерение. Глобальное меню NetMap → Администрирование → Окна → Настройки, одна строка на вкладку в «Окнах», крестик справа. Пользователь принял визуал; меню «Окна» пока оставить, не расширять до появления реальных потребителей.

Внешнее ревью исходного diff и обоих corrective выполнено. По отчётам агента: 18 серверных тестов, миграция и alembic check, сборка и 7 браузерных сценариев; corrective 01 — 8 адресных, corrective 02 — 5 адресных тестов. Локальное выполнение независимо не воспроизводилось; ручная оценка UI положительная, полный ручной многопользовательский сценарий отдельно не подтверждён. GitNexus совокупный PARTIAL/UNKNOWN (регистрация app/main.py, сигнатуры); corrective 01 CRITICAL, 02 MEDIUM. Альтернативные проверки по коду и тестам, ограничение графа остаётся. Временные стенды остановлены по отчёту; штатная ревизия БД отдельно не проверена.

Далее R01-05 — первый защищённый Workspace (атомарное создание, системная карта, персональная группа владельца, scoped reads); R01-06 — совместный доступ и защита последнего владельца, предварительно. Контракт R01-05 согласовать по текущим документам и коду. R01 и G2 OPEN, T-04 ACCEPTED, T-05 OPEN. Не расширять администрирование или IAM до реальной необходимости.
