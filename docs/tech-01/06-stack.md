# LAB-06 — итоговое технологическое решение TECH-01

**LAB-06 CLOSED/ACCEPTED пользователем · 2026-12-04.** LAB-00–05 CLOSED/ACCEPTED; main `1c4f275844b8e1fc00889b4065aed6f4168a6993`, lab `c4b69c70255dd4b0cb9413cbb852471ffff629ec`. [Итог интеграции](05-accepted.md) · [Результаты исследования](README.md) · [DEC-06](../g2-decomposition/06-linear-roadmap.md). Достаточно для ограниченного начала G2, не доказана готовность полного профиля. Ни одного нового планового лабораторного эксперимента. Стек согласован пользователем; нормативный перенос в main ещё не выполнен, не merge lab.

## T-04 — принятое решение KEEP / ADAPT / REPLACE

| Компонент | Решение и предел |
| --- | --- |
| PostgreSQL / транзакционное хранилище | KEEP как единый canonical source of truth. Адаптация ownership/Workspace/revision и миграции по предметному контракту. 65535 bind params — дефект глобального пути, не ограничение ёмкости. |
| Python / FastAPI / Uvicorn / SQLAlchemy / psycopg / Alembic | KEEP стек и подход Docker-only/pinned. ADAPT сервисы и scoped queries, проверка прав/атомарности/истории. Нет оснований менять язык, ORM, СУБД. Версии действующего main/lockfiles как исходная база, обновления отдельно по необходимости. |
| Предметное ядро G1, resolver, L1/optical/evidence | KEEP семантику и пригодные алгоритмы, ADAPT границы владения/identity/read context/ACL; не копировать legacy API/fallback вопреки G2. Адресные решения KEEP/ADAPT/REPLACE кода до каждого потребителя; не обещать весь код G1 неизменным. |
| Frontend | REPLACE UI целиком новым Workbench с нуля, KEEP React/TypeScript/Vite как инфраструктурный стек, HTML/CSS/DOM для форм/таблиц/навигации. React в новом стенде не benchmarked — это выбор минимальной смены известных инструментов, не экспериментальное превосходство React. React Flow не обязательная зависимость и не база нового Workbench; ELK и старую геометрию не переносить автоматически. |
| Графический renderer | Выбрать native Canvas 2D как основной, аппаратное ускорение опционально. R2 ACCEPTED как стартовое инженерное решение для локальных/compact путей, полный профиль INCONCLUSIVE (motion/real iGPU/live compact). SVG — reference, Pixi/WebGL/WebGPU отклонены для основного renderer в исследованных вариантах. Не строить универсальный multi-renderer framework. |
| Derived scene / hit testing | ADAPT концепцию shared scene и packed AABB (segment records, exact narrow phase, canonical refs/blockers/порядок). Производные вычисления не меняют topology; layout/routing/LOD thresholds лаборатории не нормативны. |
| Размещение вычислений | ADAPT main для компактного overview, малого FOCUS, UI/state/draw/hit; обычный Web Worker для тяжёлой подготовки по доказанной нагрузке. Один bounded job lifecycle, revision/request/cancel/stale guard, учитывать transfer/clone. Не фиксировать числовой threshold без потребителя. При недоступности Worker сохранить контекст и доступные локальные операции либо явно недоступную тяжёлую операцию. Не обещать полный LARGE fallback. |
| Scoped read / данные | ADAPT scope-first OVERVIEW→AREA→FOCUS, детали отдельно, bounded inventory/occupancy, 0 глобальных L2 из физической сцены. Серверный compact projection актуальный с ACL/revision ещё разработать, offline batch не продуктовая Location/ACL. Не передавать полный blueprint/портовый каталог ради обзора. |
| Развёртывание | KEEP Docker Compose/Nginx, pinned dependencies, миграции до запуска, автономные assets, HTTPS/права по отдельным требованиям. Не требовать GPU или внешнего CDN. |
| Альтернативы | Redis/Valkey, graph DB, RAM graph, WASM/OffscreenCanvas, иной язык, новый renderer — DEFERRED до подтверждённого bottleneck у потребителя. Не добавлять предварительные платформы. |

Не переносить lab code целиком: экспериментальные adapters, API, snapshot batch, fixtures, UI и harness — reference/evidence. Принятые механизмы адаптировать обычными bounded milestones с актуальным AGENTS.md и каноническими контрактами; не cherry-pick без адресного ревью. Канон один; производные read models восстанавливаемы, версии Workspace/revision/access, защита от stale, не самостоятельные факты.

## T-05 и обязательные ворота

LAB-00 профили/цели сохранить без ослабления, в качестве исходных исследовательских бюджетов; T-05 не объявлять закрытым полностью, эксплуатационные бюджеты/RTT/реальные профили и приёмку конкретизировать до соответствующих consumers. PERF-002/003/004/005 и IA остаются открытыми. [Остаточные риски и адресация](06-risks.md). Начало R01 допустимо без решения поздних графических/вычислительных рисков; зависимые функции не принимать до прохождения своих ворот. 

[Интерпретация эксплуатационных нагрузок](06-workload-context.md) — контекст для будущего T-05, без изменения исследовательских целей.

## Следующий порядок

LAB-06 принят в notes. Следующий bounded milestone TECH-01-DOCS-01 — нормативный перенос принятого решения. Пользователь создаёт ветку `docs/tech-01-transfer-01` от проверенного main; один docs-only milestone переносит решение T-04, состояние T-05, evidence/ограничения и актуализирует TECH-01/OPEN_DECISIONS/BACKLOG/PROJECT_STATE/архитектурную документацию по действующим связям, не меняет продуктовые требования и не объявляет G2/производительность принятыми. Внешнее ревью, ff-only merge, push. Lab сохранить. Затем адресно сверить R01 S0–S3/FND/WB с фактическим main и согласовать первый bounded реализационный срез (ownership/identity/migration/access в зависимости от кода), не начинать всё R01 одним prompt. После документационного перехода — продуктовая реализация, без LAB-07.
