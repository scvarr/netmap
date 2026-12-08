# TECH-01 — актуальная точка входа

**2026-12-04. G1 CLOSED/ACCEPTED; G2 OPEN; TECH-01 и T-04 CLOSED/ACCEPTED; T-05 OPEN.** Main: `568cc686542febe6d2a67b551f17fa6b3d9bdbff`; принятый lab: `c4b69c70255dd4b0cb9413cbb852471ffff629ec`. HEAD всегда проверить заново. Ветка lab/tech-01 сохраняется, не merge в main.

## Текущая работа

LAB-03: контракт принят пользователем. LAB-03A CLOSED/ACCEPTED (REV-01), актуальный SVG baseline — [приёмка LAB-03A](03a-accepted.md). LAB-03B CLOSED/ACCEPTED, [итоги и актуальная парная база R1/R2](03b-accepted.md). LAB-03C.1 CLOSED/ACCEPTED, [результаты R3/R4](03c1-accepted.md). LAB-03C.2 и LAB-03 CLOSED/ACCEPTED, [итоги графики](03c2-accepted.md). LAB-04 CLOSED/ACCEPTED, [результаты вычислений](04-accepted.md). LAB-05 CLOSED/ACCEPTED, [итоги интеграции](05-accepted.md). Все плановые эксперименты завершены. [LAB-06](06-stack.md) CLOSED/ACCEPTED пользователем. TECH-01-DOCS-01 CLOSED/ACCEPTED, merged. Следующий этап R01 (не начат). [Остаточные риски](06-risks.md). Общий [контракт LAB-03](03-renderers.md). Разбиение C.1/C.2 согласовано. [LAB-00: действующие профили и методика](00-launch.md) — адресно по оглавлению. [DEC-04](../g2-decomposition/04-workbench.md) §2/6 и [целевой контракт проекции в main](https://github.com/scvarr/netmap/blob/main/docs/contracts/06-projection.md) — границы графики. Не повторять весь аудит или DEC.

## Принятые результаты (история по ссылкам, не обязательный reading list)

| Срез | Итог | Ключевые остаточные ограничения |
| --- | --- | --- |
| [LAB-00](00-launch.md) | ACCEPTED, протокол | DEV + STANDARD-EMU/LIMITED-EMU не реальные корпоративные ПК; бюджеты исследовательские |
| [LAB-01](01-current.md) | ACCEPTED | исходные hotspots, 65535 bind params в глобальном LARGE |
| [LAB-02A](02a-scoped-reads.md) | ACCEPTED, CONFIRMED для локальных чтений | SMALL details p95 469,8→20,6 мс; PORT_HEAVY FOCUS 5036,8→63,3 мс; scoped LARGE работает, полный L1 нет |
| [LAB-02B](02b-inventory.md) | ACCEPTED, B.1 CONFIRMED/B.2 PARTIAL | LARGE полный каталог 88,2 МБ/10,11 с медиана, ограниченная страница 142,2/23 мс equipment/Cable; PORT_HEAVY equipment/поиск >200 мс; occupancy SCOPED ×10 +29,4% |
| [LAB-02C](02c-client.md) | ACCEPTED | SMALL OVERVIEW warm structural p95 711,4 мс; 0 лишних L2 и inventory при открытии; MEDIUM AREA 12126 DOM/7421 SVG; pan/zoom p95 rAF 83,4/100 мс SMALL/MEDIUM, 0 повторных layout; CONTROL 100/100. малый контроль финального SHA подтверждён в A, 0 L2 |
| [LAB-03A](03a-accepted.md) | ACCEPTED, R1 LAB-03A-REV-01 | CONTROL 300/300 + focus input 500/500; DEV 59,95 rAF/с p95 16,8 мс; MEDIUM STANDARD focus wall59,1 мс, applied DOM8,9 мс, max long task101 мс; независимые действия >25% |
| [LAB-03B](03b-accepted.md) | ACCEPTED, R1/R2 paired | MEDIUM STANDARD B wall156,9→100,42 мс, focus71,73→18,07; синхронная работа камеры80,4→2922,6 мс/30с; оба >25% filter rebuild; R2 software LIMITED подтверждён |
| [LAB-03C.1](03c1-accepted.md) | ACCEPTED, WebGL2/WebGPU аппаратно DEV/STANDARD | 2000/2000, MEDIUM STANDARD focus wall17,52/19,78 мс, camera859/1071,1 мс/30с, max long task341/322 мс; LIMITED N/A; все R1–R4 до C.2 |
| [LAB-03C.2](03c2-accepted.md) | ACCEPTED, R2 INCONCLUSIVE full profile, R1/R3/R4 REJECTED main | 3100/3100, fallback R2; LARGE OVERVIEW общий индекс 64,7 млн записей, B181МБ/A120МБ, opening FAIL; R2 MEDIUM residual WS+22,46% |
| [LAB-04](04-accepted.md) | ACCEPTED, AABB/compact + ограниченный Worker | LARGE 64,7 млн→6144 segment records; compact2,43MB; STANDARD M2204,7→150мс; MEDIUM independent64,6→33,4мс, LIMITED growth26,2%; live compact API INCONCLUSIVE |
| [LAB-05](05-accepted.md) | ACCEPTED, интеграция | 200/200 CONTROL; mixed campaign p95≤31,1/33,2мс; 80 cycles sampled PASS; AREA601,2мс и concurrency4,02× FAIL; LARGE motion FAIL; live compact N/A |

Raw evidence: [LAB-02C REPORT](https://github.com/scvarr/netmap/blob/132f28d6fc429e0203fbdda70f9e7966ff967be6/lab/tech-01/results/LAB-02C/REPORT.md), остальные отчёты адресно из lab. Не считать rAF presented frames, structural ready интерактивной готовностью; Presented frames, реальная iGPU, single long job BACKGROUND-10, live compact и эксплуатационные бюджеты открыты; выбранная комбинация прошла выборочные caps/release 20 cycles в LAB-05. [FN-061/062](../FIELD_NOTES.md) OPEN, не чинить в LAB-03. Исходные падения не объявлять исправленными.

## Дальше

**2026-12-08:** [Уточнение эксплуатационной оценки конкурентного чтения T-05](07-product-concurrency.md) согласовано пользователем при R02-01; исторические LAB-00–06 неизменны. Перенос в нормативную документацию main при плановой сверке R02.

## Ограничение остатка TECH-01

**ACCEPTED пользователем · 2026-12-04.** Изначально ограничено тремя плановыми экспериментами. LAB-03C.2, LAB-04 и LAB-05 приняты; плановых реализационных экспериментов больше нет. LAB-06 — документационное заключение и согласование стека/границ переноса, не новый эксперимент. Затем уточнение первого bounded milestone R01 и начало G2. Не разрастаться в новые серии сравнения технологий; обязательные corrective только по дефектам согласованного контракта, не для улучшения проигравшего результата. Неопределённость честно маркировать INCONCLUSIVE и переносить адресные проверки в потребляющие milestones, если она не препятствует обоснованному решению T-04/T-05. Не ослаблять гарантии корректности и безопасности.

LAB-03C.2: согласованная матрица, последовательные gates; раннее прекращение дорогих серий при доказанной непригодности или недостоверном входе, без повторения первичной матрицы. LAB-04: один ограниченный эксперимент по размещению вычислений, только гипотезы, которые меняют архитектурное решение; DB-кандидаты не обязательный перебор. LAB-05: одна интегральная проверка достаточной комбинации. Контракты LAB-04 и LAB-05 согласованы; новых плановых экспериментов не добавлять. Не исследовать до начала G2 весь будущий L2/L3, массовую диагностику, импорт/планирование. Не требовать идеального стека.

Принятое решение LAB-06: сохранить PostgreSQL/Python/FastAPI и пригодную семантику G1, новый Workbench на React/TypeScript без обязательного React Flow; Canvas 2D как основной renderer, полный профиль INCONCLUSIVE, SVG/GPU не исследовать повторно; Web Worker — для тяжёлой подготовки MEDIUM, M для compact/FOCUS по LAB-04, вычислительный граф в RAM отложен до потребляющего milestone. Redis/Valkey, WASM, иные СУБД/языки не вводить без измеримой необходимости. T-04 закрыт; T-05 уточняется у потребителей.


LAB-06 и TECH-01-DOCS-01 ACCEPTED. Следующий первый продуктовый bounded milestone R01. [Эксплуатационный контекст](06-workload-context.md) — LARGE как стрессовый профиль, частота L1/L2/L3 как продуктовая гипотеза, без изменения LAB-00 целей. [LAB-04-DB](04-db-research-notes.md) — сохранённые гипотезы; отдельный DB-эксперимент отложен до реального bottleneck в G2 по согласованию пользователя. Backend подтверждён только для измеренных операций, стек выбран, нормативный перенос выполнен. Один canonical source of truth, производные данные восстанавливаемы, версии и инвалидация обязательны. Сохранять равный суммарный бюджет CPU/RAM. Принятые механизмы адаптировать обычными milestones; не сливать экспериментальную ветку.


## Закрытие TECH-01

TECH-01-DOCS-01 CLOSED/ACCEPTED, ff-only merge/push подтверждён: main `568cc686542febe6d2a67b551f17fa6b3d9bdbff` (2026-12-04). [Нормативный TECH-01](https://github.com/scvarr/netmap/blob/568cc686542febe6d2a67b551f17fa6b3d9bdbff/docs/open/TECH-01.md) · [проверенный diff](https://github.com/scvarr/netmap/compare/1c4f275844b8e1fc00889b4065aed6f4168a6993...568cc686542febe6d2a67b551f17fa6b3d9bdbff). Один коммит, 15 Markdown-файлов; CURRENT/TARGET разделены, T-04 CLOSED/ACCEPTED, T-05 OPEN, G2 OPEN, application code/предметные границы/FN неизменны. Ревью полного diff и существенных ссылок; 148 local links/9 pinned refs и diff --check по отчёту агента, независимо весь автоматический прогон не повторялся. Docker, application tests и GitNexus detect_changes не требуются. Лабораторная ветка `c4b69c70255dd4b0cb9413cbb852471ffff629ec` сохранена. Следующий этап R01, первый bounded milestone ещё не согласован/не начат. В новом чате читать актуальный main и DEC-02/S0–S3/DEC-06 адресно, не повторять аудит/лабораторию.
