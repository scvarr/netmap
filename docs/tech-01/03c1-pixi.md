# LAB-03C.1 — PixiJS: GPU renderer

**Контракт ACCEPTED пользователем · 2026-12-04. Реализация NOT STARTED.** База `ebb4b2d4c2690c6c8d766c0d3c0b320c8d8e4293`. [Общий контракт](03-renderers.md) · [Принятый парный baseline](03b-accepted.md). Согласованное разбиение C на C.1 (renderer/primary matrix) и C.2 (финальная проверка масштабирования, устойчивости и сравнение) не изменяет общий scope. Обе границы в lab/tech-01, каждый commit/push/review, C.2 только после принятия C.1. T-04/T-05 OPEN.

## Цель и реализация

R3 — PixiJS/WebGL; R4 — тот же прототип на WebGPU при фактической доступности. Закрепить конкретную версию и зависимости, проверить лицензию, сборку/развёртывание без внешнего CDN, изоляцию от production. Не добавлять второй движок или production dependency ради эксперимента. Фиксировать реально выбранный backend, не считать preferred API или автоматическое переключение доказательством WebGPU. При недоступности R4 — N/A с причиной, не обходить security flags. Локальный secure context не доказывает корпоративный HTTP deployment.

Сохранить общий LAB-03A-REV-01 scene/payload/oracle/checksum, общий hit index, refs/LOD/selection/geometry/camera/viewport/DPR, порядок и видимый состав, текст, толщины, FACE/temporary, portals, Cable. Реальная отрисовка GPU-сцены, не скрытая SVG/Canvas-подмена. GPU retained objects, batching/culling/cache допустимы только при эквивалентном видимом результате; стоимость init, shader/texture/glyph preparation/upload, rebuild, памяти и release учитывать. Не оптимизировать R1/R2 или менять общий layout. Единый harness LAB-03B, общие метки event→state→submission/wall/pixel verification, отдельные GPU-specific phases, не приписывать command submission presented frame. Проверить кадр/пиксели, идентичность refs, отрицательные пробы; не использовать всю сцену как одну растровую текстуру ради искусственного ускорения.

## Primary matrix

Для каждого доступного R3/R4: SMALL/MEDIUM/PORT_HEAVY DEV, MEDIUM STANDARD-EMU, 5+50 A/B, 5+100 focus, 5 cold; 3×30с motion SMALL/MEDIUM DEV и MEDIUM STANDARD с cadence500мс и счётчиками LAB-03B; MEDIUM DEV independent idle/motion/rebuild 5+50; CONTROL 100 measured в DEV 1920×1080 и адресно STANDARD 1024×768. Сопоставимые пиксельные пробы LOD0/1/2, selection, FACE и Cable, сохранение точного выбора при камере. Повторить R1/R2 только затронутые общим harness серии; иначе использовать LAB-03B paired. Контроль порядка/среды; <10% без повторов не преимущество, 10–20% проверить повтором. LIMITED не запускать как успешный R3/R4 через software WebGL или скрытый fallback: зафиксировать недоступность/реальный backend, полноценный fallback C.2. Сравнить long tasks, rAF, submission, CPU процессы, память точками, доступную GPU телеметрию, N/A раздельно. Применить бюджеты LAB-00, не SLA.

## Приёмка

C1.01 backend/версия/лицензия/изоляция; C1.02 эквивалентность/CONTROL zero errors; C1.03 сопоставимая primary matrix, стоимость подготовки и движения; C1.04 доказательства доступности R4 и границ профилей; C1.05 raw/report/команды/адресные тесты/сборка/GitNexus/Docker pre/postflight, commit/push. Не выбирать окончательный renderer. Не реализовывать C.2, Workers/WASM/OffscreenCanvas, production G2, исправления SQL/FN. Прежние raw неизменны, отдельные results/LAB-03C1. Main не менять. Сохранить lab volume, остановить лабораторное окружение, user netmap неприкосновенен.
