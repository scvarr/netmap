# LAB-06 — итоговое технологическое решение TECH-01

**LAB-06 CLOSED/ACCEPTED пользователем · 2026-12-04.** LAB-00–05 CLOSED/ACCEPTED; база исследования main `1c4f275844b8e1fc00889b4065aed6f4168a6993`, lab `c4b69c70255dd4b0cb9413cbb852471ffff629ec`. [Итог интеграции](05-accepted.md) · [Результаты исследования](README.md) · [DEC-06](../g2-decomposition/06-linear-roadmap.md). Достаточно для ограниченного начала G2, не доказана готовность полного профиля. Ни одного нового планового лабораторного эксперимента. Стек согласован, нормативный перенос принят и слит в main `568cc686542febe6d2a67b551f17fa6b3d9bdbff`; [нормативное решение](https://github.com/scvarr/netmap/blob/568cc686542febe6d2a67b551f17fa6b3d9bdbff/docs/open/TECH-01.md).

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

TECH-01-DOCS-01 CLOSED/ACCEPTED, ff-only merge/push подтверждён: main `568cc686542febe6d2a67b551f17fa6b3d9bdbff` (2026-12-04). [Нормативный TECH-01](https://github.com/scvarr/netmap/blob/568cc686542febe6d2a67b551f17fa6b3d9bdbff/docs/open/TECH-01.md) · [проверенный diff](https://github.com/scvarr/netmap/compare/1c4f275844b8e1fc00889b4065aed6f4168a6993...568cc686542febe6d2a67b551f17fa6b3d9bdbff). Один коммит, 15 Markdown-файлов; CURRENT/TARGET разделены, T-04 CLOSED/ACCEPTED, T-05 OPEN, G2 OPEN, application code/предметные границы/FN неизменны. Ревью полного diff и существенных ссылок; 148 local links/9 pinned refs и diff --check по отчёту агента, независимо весь автоматический прогон не повторялся. Docker, application tests и GitNexus detect_changes не требуются. Лабораторная ветка `c4b69c70255dd4b0cb9413cbb852471ffff629ec` сохранена. Следующий этап R01, первый bounded milestone ещё не согласован/не начат. В новом чате читать актуальный main и DEC-02/S0–S3/DEC-06 адресно, не повторять аудит/лабораторию.
