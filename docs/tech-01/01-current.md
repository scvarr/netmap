# TECH-01 · LAB-01 — baseline CURRENT

**CLOSED/ACCEPTED · 2026-12-03.** Внешнее ревью исходного SHA `7cd0ae5410d38ba5e33f9e8fa2fe55cc547e170d` и corrective `f00ab27b82bf4b8411a3c3bdde4c1cf530299329`. HEAD lab/tech-01 подтверждён, main неизменен `1c4f275844b8e1fc00889b4065aed6f4168a6993`. [LAB-00](00-launch.md), [отчёт](https://github.com/scvarr/netmap/blob/f00ab27b82bf4b8411a3c3bdde4c1cf530299329/lab/tech-01/results/LAB-01/REPORT.md), [corrective diff](https://github.com/scvarr/netmap/compare/7cd0ae5410d38ba5e33f9e8fa2fe55cc547e170d...f00ab27b82bf4b8411a3c3bdde4c1cf530299329). Приёмка исследовательского baseline, не G2/PERF или выбор стека. Ветка не сливается и не удаляется.

## Доказанные наблюдения

| Сценарий | CURRENT |
|---|---|
| SMALL object details | p95 469,8 мс, 1566 SQL |
| SCOPED ×10 | 15390 SQL, 2 измерения 3,97/4,40 с, размер ответа прежний 55621 Б; p95 не установлен |
| PORT_HEAVY FOCUS | p95 5036,8 мс, 18457 SQL, из них 18432 запросов владельцев точек |
| LARGE | 131072 окончаний, 50/50 отказов карточки, FOCUS и inventory из-за лимита 65535 bind-параметров; map metadata и exact trace доступны |
| Inventory SMALL/PORT_HEAVY | p95 798,3 мс / один прогрев 26,05 с; глобальные чтения и повторные сканирования |
| PORT_HEAVY exact/group | 14,9/330,5 мс p95, 11/317 SQL; group 48 точных пар в исходном порядке |
| Bulk preview/write 48 | p95 45,4/131 мс, запись 50/50 |
| SMALL warm reload | p95 2496 мс структурной готовности |
| SMALL pan/zoom | 44,4–44,6 rAF/с, p95 интервала rAF 83,4 мс, max long task 138 мс |
| PERF-005 | физическая карта запускает глобальную L2-проекцию (POST пустой области) |

Код подтверждает глобальное чтение и фильтрацию в resolver физической проекции и деталей, N+1 в CanonicalRepository.get_connection_point_records, повторные индексы/сканирования и ленивые чтения в CatalogInventoryResolver. Не доказана необходимость замены Python/FastAPI/SQLAlchemy/PostgreSQL; сначала проверить адресную гипотезу scoped reads/пакетности. Renderer не выбран: затраты React/React Flow/SVG/прикладного кода/браузера полностью не разделены. PERF-002/005 нарушены в CURRENT, PERF-003 и G1 проверены в применимых границах, не закрывать G2.

## Повторное ревью

REV-01 CLOSED: [протокол](https://github.com/scvarr/netmap/blob/f00ab27b82bf4b8411a3c3bdde4c1cf530299329/lab/tech-01/results/LAB-01/corrective/PROTOCOL.md). PORT_HEAVY 5+50 запросов, суммарно 267,743 с; одиночный бюджет 6 с, общий отключён (явный --case-budget 0); SMALL browser 120 с/47 и 180 с/50. Исторический argv восстановлен по журналу агента, отсутствует в исходном JSONL; исходные raw файлы не изменились по diff; новые серии пишут protocol.

REV-02 CLOSED: CONTROL seed 42, [паспорт и сырые ответы](https://github.com/scvarr/netmap/tree/f00ab27b82bf4b8411a3c3bdde4c1cf530299329/lab/tech-01/results/LAB-01/corrective). Независимо сверены membership AB/ABC/ABCD, точные внешние продолжения (локальное/удалённое окончание, объект, Cable, ConnectionMember), exact trace REACHABLE 32 перехода с evidence в порядке, 108,5 мс/74 SQL (одиночный замер). Вертикальная плата, трансивер, плотная панель — assertions в сценариях. Не измерена задержка изменения membership на уже открытой карте; отдельные карты открыты последовательно. CONTROL обязателен как oracle для scoped reads: сохранять off-map continuation, не ограничивать resolver канонической связности составом SavedMap.

REV-03 CLOSED: проверены 9/9 опубликованных подтверждённых выборов точного трансивера, 4,7–6,2 мс до наблюдаемого CSS-состояния выбора, 11–13,7 мс до rAF. DOM hit, rAF, структурная/интерактивная готовность, видимый кадр различены; не выдавать proxy за полную latency. Второй запуск CONTROL (одинаковый паспорт/ответы, 9/9) заявлен агентом, отдельные raw второго прогона не опубликованы.

Остатки: MEDIUM/EMU неполные серии из-за сервера, LARGE недоступна часть функций; p95 длинного exact, удержание памяти 20 циклов, GPU/swap attribution, изменение membership открытой карты и BACKGROUND-10 переносятся к релевантным экспериментам. Реальной iGPU нет. 4 исходных падения тестов (1 Pytest, 3 Vitest) не вызваны LAB-01, не считать гарантии по ним пройденными; не исправлять независимо в Lab. GitNexus critical исходно/high corrective, межъязыковые ссылки unverified, изменённые шаги лабораторные; diff приложения пуст. Docker isolation подтверждена конфигурацией и опубликованным журналом, lab stopped, volume сохранён, netmap healthy. Координатор локально тесты/замеры не запускал и не проверял все изображения/исторический большой файл; reviewed diff, код измерений, ключевые raw и журналы.

## Следующий шаг

LAB-02 — адресные гипотезы CURRENT, отдельное согласование границ перед prompt. Предложенный порядок: сначала scoped read для object details и L1 FOCUS + устранение N+1 на этих путях, сравнение SMALL/SCOPED/PORT_HEAVY/LARGE и CONTROL; далее каталог (индексация/пакетность/scoping) и ненужная L2-проекция, затем сопоставимые графические измерения. Не объявлять окончательный стек и не начинать G2. Не требовать полного повторения baseline после каждой гипотезы. T-04/05 OPEN. FIELD_NOTES/main не изменяются.
