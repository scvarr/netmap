# LAB-03B — итоговая приёмка

**CLOSED/ACCEPTED · 2026-12-04.** База `75fe3d93825179a3b8b887d2b27070a6bcb49df0`, принятый lab `ebb4b2d4c2690c6c8d766c0d3c0b320c8d8e4293`, main `1c4f275844b8e1fc00889b4065aed6f4168a6993` неизменен. [Diff](https://github.com/scvarr/netmap/compare/75fe3d93825179a3b8b887d2b27070a6bcb49df0...ebb4b2d4c2690c6c8d766c0d3c0b320c8d8e4293) · [REPORT](https://github.com/scvarr/netmap/blob/ebb4b2d4c2690c6c8d766c0d3c0b320c8d8e4293/lab/tech-01/results/LAB-03B/REPORT.md). Один коммит, 129 файлов, только lab/reference и новые результаты; прежние raw/production не менялись. B01–B05 PASS в исследовательских границах. R2 остаётся кандидатом, не выбран стек.

## Независимая сверка

Паспорта/oracle побайтно совпали с REV-01, scene/layout/routing/hit не изменены. Общий harness, R2 один настоящий Canvas, общие примитивы/overlay, снимки пикселей. Проверены raw: на каждом R1/R2 200 CONTROL, 500 focus, 500 A/B readiness, всего 2400 измеренных выборов с совпадающими refs/проверкой контура (≥2 ожидаемых границ), 12 portal probes exact по двум renderer. 17 пар снимков по сводке pixelmatch threshold0,1 без AA, max1,169%; визуально просмотрена пара MEDIUM DEV LOD2, геометрия/подписи соответствуют, различия растеризации. Нельзя считать 1,17% общим допустимым порогом для будущих сцен; это наблюдение. Адресные тесты пустого гнезда/двух совпадающих продолжений не реальные браузерные fixture.

## Актуальная парная база R1/R2 — только LAB-03B

p95 мс A wall/B wall/focus wall/submission/focus с пикселями (SVG → Canvas):
- SMALL DEV: 17,43→21,02 /25,33→25,35 /9,31→4,02 /1,60→1,60 /62,45→48,71.
- MEDIUM DEV: 20,98→21,57 /31,66→30,32 /12,25→4,20 /1,41→1,61 /63,29→46,59.
- PORT_HEAVY DEV: 20,58→20,89 /22,49→22,28 /3,76→3,37 /0,50→0,70 /47,13→47,86.
- MEDIUM STANDARD: 79,456→31,633 /156,901→100,419 /71,726→18,067 /10,815→9 /132,411→73,387. B graphicsWork p95 20,975→4,155; long tasks 57→4, max99→78 мс (обе >50). Ключевые числа независимо пересчитаны по raw.
- PORT_HEAVY LIMITED: 33,73→28,87 /48,78→48,18 /13,05→15,33 /2,50→2,60 /49,92→49,22.

Wall до чтения состояния ≠ проверка пикселей ≠ presented frames. Снимки после каждого действия влияют на условия между trials; одинаковая методика обоих. B локальный сохранённый payload, SQL вне замера. Старая LAB-03A-REV-01 серия по иной методике не парный baseline.

Движение: 60 циклов/1080 camera updates в 30 с, 3 окна на cell. Медиана синхронной работы SVG→Canvas, MEDIUM DEV 17,4→623,4 мс; STANDARD 80,4→2922,6; LIMITED 53,5→2906,5. Это 35–54× больше синхронной работы, НЕ замедление FPS/общего CPU. Все 24 окна p95 rAF16,8 мс, long tasks0, layout/routing0 по summary; MEDIUM LIMITED R2 max33,4 мс, 59,89–59,95 callback/с. Canvas перерисовывает всю видимую сцену на каждый event, SVG transform retained nodes; вывод о конкретных прототипах, не фундаментальном пределе Canvas. CPU renderer/GPU process перераспределяется; GPU process CPU ≠ GPU utilization. В MEDIUM DEV filter idle→rebuild R1 14,704→25,561, R2 9,303→15,373 (>25%); form motion R1 +34,5%, R2 без роста; R2 area motion +18,8%. Motion независимого UI имеет 229/214 camera events, не строгая одинаковая интенсивность. Диагностический, не полный BACKGROUND-10.

LIMITED: CDP actual --disable-gpu; 2d_canvas unavailable_software, compositing/rasterization disabled_software, обычный действующий 2D context. PORT_HEAVY 100 focus действий, MEDIUM движение с начальным точным выбором и сохранением; не 100 действий MEDIUM LIMITED. Не реальная iGPU. R1/R2 рабочий набор MEDIUM около391–394 МБ, точечная оценка с shared pages; не peak/retention. Presented frames/GPU utilization/VRAM/swap N/A; memory 20 cycles, context loss/recovery, seed43/LARGE остаются C.

## Проверки и решение

GitNexus CRITICAL 140 symbols/45 flows, все сопоставленные filePath лабораторные (app/browser/canvas/compare/pixels/summarize), неполнота четырёх load receivers сохраняется. По diff, imports и сценариям изменения изолированы; риск не игнорируется, но не блокирует лабораторный срез. Сборка Vite/4 Node-теста и Docker pre/postflight по опубликованным логам, lab exited0, volume/network сохранены, user healthy. Локально тесты/снимки не генерировались; проверена опубликованная пара изображений, не все PNG. Полные production suites не нужны для данного diff. Негативные performance targets — результат исследования, не повод корректировать baseline. T-04/T-05 OPEN, lab не merge. C предложен как два последовательных bounded среза, не начинать без согласования.
