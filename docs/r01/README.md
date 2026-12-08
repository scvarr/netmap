# R01 — завершённая серия G2

**2026-12-08 · R01 — CLOSED/ACCEPTED. Все 14 milestones приняты и объединены.** Main на закрытии: `3e6e478c47af0f2ce245cd8f023c02c49dfdf119`. HEAD всегда проверить заново.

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
| R01-05 | CLOSED/ACCEPTED | [98b216430eb7](https://github.com/scvarr/netmap/commit/98b216430eb7fada5deac160f952752e582caaf9) |
| R01-06 | CLOSED/ACCEPTED | [cbe9d2c2798f](https://github.com/scvarr/netmap/commit/cbe9d2c2798f7f86e292d85d2525c18546caa3cb) |
| R01-DOCS-01 | CLOSED/ACCEPTED | [bf04e85e](https://github.com/scvarr/netmap/commit/bf04e85e3b5fd1ee7b55f6448005b88be8eebbe9) |
| R01-DOCS-02 | CLOSED/ACCEPTED | [b31d7eec](https://github.com/scvarr/netmap/commit/b31d7eec0c82ea5b56055b21912ee0580c67b66a) |
| R01-07 | CLOSED/ACCEPTED | [def1575f](https://github.com/scvarr/netmap/commit/def1575fcf9856137b6c499e51d236b861ad0d5f) |
| FN-063 | CLOSED/ACCEPTED | [f2c07357](https://github.com/scvarr/netmap/commit/f2c07357ce94b84dbee001d731b80596624fff14) |
| R01-DOCS-03 | CLOSED/ACCEPTED | [3e6e478c](https://github.com/scvarr/netmap/commit/3e6e478c47af0f2ce245cd8f023c02c49dfdf119) |

Merge/push всех 14 принятых milestones подтверждены. Удалённая ветка R01-03B на момент проверки ещё существует; команды удаления выданы, выполнение не подтверждено. Удаление удалённой ветки R01-UX-01 подтверждено 2026-12-05; локальное состояние и остановка временного Compose отдельно не проверены. Ручная оценка UX Foundation положительная, визуальные детали могут уточняться с появлением реальных инженерных поверхностей. GitNexus итог R01-UX-01 CRITICAL (127 потоков, часть связей неполная); независимое ревью diff и тестов выполнено, локальные проверки по отчёту агента. GitNexus R01-03B: исходный PARTIAL/UNKNOWN, corrective 01 CRITICAL (31 процесс), corrective 02 MEDIUM. Независимое ревью и ручная оценка приняты, локальные тесты по отчётам агента; исходное ограничение графа не считать закрытым. Проверить status индекса перед новым срезом. T-04 ACCEPTED, T-05 OPEN, T-57 PARTIAL, G2 OPEN.

## Стратегия и окружения

G2 — чистая реализация с выборочным переиспользованием пригодной семантики, алгоритмов и регрессионных гарантий G1. Не возвращать legacy runtime или переходные адаптеры. Предметные контракты G2 и TECH-01 сохраняются; перенос реальных данных G1 при необходимости — отдельная задача.

- G2: `E:\Projects\netmap`, Compose project `netmap-g2`, frontend 5174, backend 8001, отдельный том `netmap-g2_postgres_data`. Alembic head `g2_0009`, штатное применение подтверждено выводом пользователя. .env и пароль существующего администратора не менять, том не удалять. Не переинициализировать.
- G1: [archive/g1-current](https://github.com/scvarr/netmap/tree/568cc686542febe6d2a67b551f17fa6b3d9bdbff), checkout `E:\Projects\netmap-g1`, Compose project `netmap`, том `netmap_postgres_data`, frontend 5173, backend 8000. Только эталон, не изменять/останавливать/очищать.
- `lab/tech-01`: `c4b69c70255dd4b0cb9413cbb852471ffff629ec`, не merge. Неотслеживаемый локальный lab/ существовал до milestones, не удалять без согласования.
- [Предыдущая подробная редакция индекса](https://github.com/scvarr/netmap/blob/3eeac9e5b4d2510e24ddab72236fd24bb34c6c4d/docs/r01/README.md) сохраняет историю, отчёты и исходные решения. [TECH-01](../tech-01/README.md), [декомпозиция G2](../g2-decomposition/README.md).

## Принятые срезы и ограничения

[Фиксированная предыдущая редакция индекса](https://github.com/scvarr/netmap/blob/c3e2fcb91f7d15ba9e54b83e49a6719bb0fee56e/docs/r01/README.md) сохраняет полный контекст R01-04–06, R01-DOCS-01/02, предыдущие corrective, свидетельства и решения. R01-06: независимые области прав, читатель/редактор/владелец, последний эффективный владелец, антиэскалация, пакетная проверка открытых сетей без продления session_idle, SearchCombobox. Переиспользовать у следующих потребителей, не переделывать остальные селекторы без основания.

**R01-07 — CLOSED/ACCEPTED.** База `b31d7eec`, [реализация ef8041c3](https://github.com/scvarr/netmap/commit/ef8041c3fa75ca2f46104be3daffca7e9fa41096), [corrective 01 6e0fbcad](https://github.com/scvarr/netmap/commit/6e0fbcad5e3d326c73def110407fa934fc3aee95), [corrective 02 и итог def1575f](https://github.com/scvarr/netmap/commit/def1575fcf9856137b6c499e51d236b861ad0d5f). Main подтверждён, удалённая рабочая ветка пока существует. LC-01–14 приняты: архив/разархив, независимая lifecycle_revision, чтение архива по правам, guard require_engineering_write, администрирование в архиве, последний владелец/антиэскалация, атомарные переходы/аудит/исход. Фильтр активные/архивные/все, актуализация открытых контекстов и черновиков; REV-01 гонка чтений исправлена, UX-01 приложенческие подтверждения с зафиксированной ревизией, UX-02 единый зелёный/янтарный маркер. Пользователь подтвердил UI и причину отказа входа новых пользователей (отсутствие app.access, не регрессия auth). [Приёмка](https://github.com/scvarr/netmap/blob/def1575fcf9856137b6c499e51d236b861ad0d5f/docs/acceptance/R01-07.md). Агент: 15 интеграционных, 18 браузерных исходно, corrective 01 — 24, corrective 02 — 27 + 12 повторных, сборка; g2_0008→0009 и alembic check на изолированных стендах. T-05 локальные p95 9,28/15,52/17,84/9,85 мс при 25 доступных/100060 закрытых против 150/100/100/75 мс. GitNexus CRITICAL, частичный/UNKNOWN анализ сигнатур и readWorkspaceMetadata; адресные проверки и внешнее ревью выполнены. Координатор локально не воспроизводил тесты, замеры, Compose или миграцию. Штатный g2_0009 подтверждён пользователем при закрытии R01.

## FN-063 и закрытие R01

**FN-063 — CLOSED/ACCEPTED.** База `def1575f`, [итог f2c07357](https://github.com/scvarr/netmap/commit/f2c07357ce94b84dbee001d731b80596624fff14). Внешнее ревью и merge/push main подтверждены, пользователь подтвердил ручную проверку (5/5). Атомарный create_user с grant_app_access, по умолчанию false для API и старых намерений; двойное полномочие при выдаче, проверка повтора и исхода, без изменения RBAC/auth и схемы. Флажок по умолчанию включён при праве выдачи; понятные подписи групп. [Свидетельства](https://github.com/scvarr/netmap/blob/f2c07357ce94b84dbee001d731b80596624fff14/docs/acceptance/FN-063.md): 23 серверных, 6 браузерных администрация/Workspace, 11 auth на чистой БД (10 условных пропусков), сборка; зависимость тестов от локали и подставленный UI-снимок прав явно оговорены. GitNexus CRITICAL/частичный, альтернативные проверки и внешнее ревью выполнены. Локально координатор не воспроизводил. FN-063 удалён из открытого журнала после приёмки.

**R01-DOCS-03 — CLOSED/ACCEPTED.** База `f2c07357ce94b84dbee001d731b80596624fff14`, [итог 3e6e478c](https://github.com/scvarr/netmap/commit/3e6e478c47af0f2ce245cd8f023c02c49dfdf119). Внешнее ревью и merge/push main подтверждены. Девять Markdown-файлов: CURRENT, BACKLOG, README, приёмка R01-07/FN-063 и SC-06, контракты и технические OPEN. Все функциональные критерии выполнены. Агент: 122 локальные ссылки, 76 якорей, git diff --check; координатор проверил полный diff, 23 изменённые локальные ссылки/якоря, ancestry SHA и соответствие реализации. Тесты, замеры и GitNexus не повторялись (только документация); локальное состояние Compose по отчёту агента. Пользователь предоставил вывод штатного `docker compose -p netmap-g2 exec backend alembic current`: PostgreSQL, `g2_0009 (head)`. R01 закрыт. Ветка docs/r01-sync-03 ещё существует на момент подтверждения merge; выдать команды удаления. Следующая точка входа — [R02](../r02/README.md).

## Остальные обязательства G2

R02 начинает общие справочники и необходимые библиотечные права, локальные определения с актуальной проверкой lifecycle. Полное удаление Workspace — R11, не временная команда для пустой сети. Остальные разрешения/пользовательские роли/системная группа «Все пользователи» — по отдельным потребляющим срезам, не универсальная IAM заранее; аудит/retention R12, backup R13, restore/reset R14. LDAP/AD — обязательная серия после R12 до R13 вместе с административным восстановлением владения (до допуска внешних владельцев). Стабильная внутренняя identity и независимая локальная auth обязательны с первых потребителей. Персональный контекст, инженерное чтение, точные эффекты и история — по потребителям с сохранением фактов до первой применимой мутации. T-38 предупреждает с первой операции повторного использования ресурса восстановления независимо от визуального слоя. R01 CLOSED/ACCEPTED, G2 OPEN; T-04 ACCEPTED, T-05 OPEN, T-06 DECIDED, T-01/02/03/07/08/09/36/39/40/57 PARTIAL, T-37 OPEN. Журнал: 49 записей, FN-064 следующий; FN-063 выполнен, номер не переиспользовать.
