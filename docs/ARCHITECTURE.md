# Системные границы NetMap

## CURRENT

API-first core и клиент имеют отдельное состояние. SavedMap и варианты представляют общую каноническую сеть implicit workspace. Средства авторинга и ручная геометрия описаны в [состоянии проекта](PROJECT_STATE.md); подробности доступны в [зафиксированном описании](https://github.com/scvarr/netmap/blob/848a21f3753ea0974f3d6f9706213f52da5aebad/docs/ARCHITECTURE.md).

### Runtime и данные



Docker-only runtime, pinned dependencies, migrations до startup; PostgreSQL.
Тестовая БД изолирована от runtime. UI по умолчанию RU, EN через typed i18n.
API-first core независим от React state. User/ACL semantics принадлежат application layer.

Применённые Alembic revisions immutable: исправления только forward migration.
Сохраняются canonical user/network data, stable identity и retained immutable
snapshots; development-stage authoring/runtime compatibility не является целью.
Workspace JSON v17 включает типы физических окончаний, симметричную
матрицу PortType, линии и характеристики закреплённых ревизий трансиверов.
Формат сохраняет ассоциации аппаратных NetworkInterface с местами, UUID
физических линий и точные `ConnectionMember` mappings. Импорт до записи
отклоняет индексы за пределами cardinality и повторную внешнюю занятость пары
`ConnectionPoint.id` и member index. Внутренняя continuity может использовать тот же канал. Исторические данные автоматически не исправляются.
Импорт принимает пакеты v17. Справочники ModulePortType и ModuleBayType, вид посадочного
места и UUID-ссылки сохраняются в ревизиях, черновиках, кандидатах и результатах review.
Исторические snapshots внутри пакета сохраняют
исходные определения.
У ревизий ModuleTemplate непустая разводка хранится в `internal_links`.
Без этого поля разводка пуста. Импорт сверяет authored pairs с canonical
Connections и members установленной ревизии до записи.
Не добавлять old/new fallback, shadow models или translation shims ради obsolete
API. Reset данных — явная destructive операция, не побочный эффект чтения.



## DECIDED TARGET

[Основания G2](contracts/01-foundation.md) определяют владельцев данных, логические границы компонентов, стыки, invariants и правила перехода. Workspace владеет канонической сетью. Состав и геометрия представления живут в [компоновках и проекции](contracts/06-layouts.md). Их состояние не меняет точный физический resolver. Области полномочий определены в [контракте доступа](contracts/02-workspace-access.md).

| Факт или действие | Предметный владелец |
|---|---|
| Публикация, immutable revision, заготовка | [Каталоги](contracts/03-catalogs.md) |
| Location, ёмкость, идентичность экземпляра и замена | [Инфраструктура](contracts/04-infrastructure.md), [оборудование](contracts/04-equipment.md) |
| Точный канал, внутренняя и внешняя занятость, Cable | [Коммутация](contracts/05-connectivity.md) |
| Результат resolver и provenance | [Диагностика](contracts/07-diagnostics.md), [границы переноса](contracts/10-boundary.md) |
| Атомарность, конкурентность, повтор, Undo/Redo | [Транзакции](contracts/08-transactions.md) |
| Аудит и сроки, план и применение | [Аудит](contracts/08-audit-retention.md), [планы](contracts/09-planning.md) |
| Экспорт, импорт, сопоставление и зависимости | [Переносимость](contracts/10-portability.md), [импорт](contracts/10-import.md) |
| Полная копия, restore, reset и настройки | [Эксплуатация](contracts/11-operations.md), [настройки](contracts/11-settings-reset.md) |

Тестовые данные изолируются от runtime. Сохранность актуальных канонических данных, стабильной identity, защищаемых ревизий и immutable исторических записей проверяется при переходе. Применённые миграции сохраняются, эволюция схемы оформляется forward revisions по [AGENTS.md](../AGENTS.md). При замене клиента серверные решения проходят самостоятельную проверку по предметным контрактам.

### Технологический контракт G2

Серверный стек и PostgreSQL сохраняются, сервисы адаптируются под scoped reads/writes, владение и актуальные права Workspace. Новый Workbench создаётся с нуля на React/TypeScript/Vite. Целевой путь физической сцены использует scope-first OVERVIEW → AREA → FOCUS, Canvas 2D и packed AABB с точной проверкой попадания. Web Worker применяется к тяжёлой подготовке по измеренной необходимости. Границы KEEP / ADAPT / REPLACE, правила актуальности и условия применения определены в [TECH-01](open/TECH-01.md#decided-target).

## Сетевые контракты core при дальнейшем развитии



L2ForwardingContext локален; одинаковый VLAN label не доказывает общий broadcast
domain. L2Binding соединяет interface и context; encapsulation stack имеет
локальный boundary смысл, не глобальную network identity. Ingress decode и egress
encode раздельны; отсутствие правила не означает identity transform. Untagged и
internal attachment различаются. Несколько допустимых ingress/FDB candidates
сохраняются как ambiguity/conflict, не выбираются по случайному порядку.
LAG/realization transport и forwarding eligibility различны; STP/LACP operational
state не записывается на Connection. MAC assignment не является FDB, FDB target —
binding. FDB set completeness, scope, freshness и confirmed absence обязательны
для отрицательного вывода. Known unicast, unknown-unicast flood и broadcast
сохраняют отдельные ветви; loop не доказывает достижимость.

L3 IP address/prefix существуют в routing context/address family; source IP не
выбирает глобально единственный context. L3Binding связывает interface и context.
Route table выбирается явно; longest-prefix lookup в partial table не доказывает
NO_ROUTE. LOCAL, DISCARD и FORWARD — разные dispositions; next hop resolution
учитывает gateway/interface, recursion, neighbor completeness, scope и циклы.
ECMP сохраняет candidates/branches, не обещает конкретный dataplane hash. L3
reachability и packet trace — разные queries, обратный путь не следует из прямого.

Security policies имеют attachments/stages и ordered first-match с three-valued
predicates. UNKNOWN более раннего правила не разрешает безусловно взять позднее.
Explicit default, coverage и отсутствующая policy не взаимозаменяемы. PacketState
immutable на шаге; NAT создаёт новую lineage, не переписывает исходную evidence.
Hypothetical pool allocation не является фактом существующей NAT binding.

PacketProcessingPlan — typed control-flow, не универсальный vendor pipeline.
Plan attachment/traffic class выбираются явно; transitions не должны скрывать
ambiguity. PACKET_MARK — local processing metadata, не сетевой заголовок;
ROUTING_POLICY выбирает table до ROUTE_DECISION. Изменивший routing basis NAT
требует явного reroute semantics, не скрытого повторного lookup. На межузловой
handoff local metadata не переносится как packet facts. Повреждённые plan/refs
дают MODEL_ERROR, а не сетевой BLOCKED. Эти границы применяются к core;
открытые persistence/UI extensions остаются будущими решениями.



## OPEN

Схема, FK, API, механизмы конкурентности, бюджеты и детали размещения вычислений в пределах принятого контракта решаются адресно по [OPEN](OPEN_DECISIONS.md). Критерии перехода и сохранения core описаны в [приёмке](acceptance/ACCEPTANCE.md) и [регрессиях G1](acceptance/G1_REGRESSIONS.md).
