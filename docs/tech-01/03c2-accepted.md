# LAB-03C.2 — итоговая приёмка LAB-03

**CLOSED/ACCEPTED · 2026-12-04.** База `7090b5711d4704145a036e92eed39d1cd07d6cd3`, принятый lab `64a1594ec2a90cd4200ef41ed4bddf9ebb5e0057`, main `1c4f275844b8e1fc00889b4065aed6f4168a6993` неизменен. [Diff](https://github.com/scvarr/netmap/compare/7090b5711d4704145a036e92eed39d1cd07d6cd3...64a1594ec2a90cd4200ef41ed4bddf9ebb5e0057) · [REPORT](https://github.com/scvarr/netmap/blob/64a1594ec2a90cd4200ef41ed4bddf9ebb5e0057/lab/tech-01/results/LAB-03C2/REPORT.md). 1 коммит, 188 файлов, только lab/reference и новые результаты, прежние raw/production неизменны. C2.01–05 PASS в исследовательских границах, не все performance targets PASS. LAB-03 закрыт, без повторного перебора renderer.

## Входы и correctness

Seed43 MEDIUM 64 объекта/2048 точек/741 пары (тот же масштаб, другие IDs/распределение), LARGE FOCUS 2/64/25, OVERVIEW 4096/131072/49152. c2-input.py сверяет SQL membership, cardinality и exact pairs с API, объединяет полные connected components в партии ≤64, проверяет boundary refs. 64 запроса snapshot 17,36с, FOCUS HTTP33,4мс — единичный захват, не p95. Полный snapshot offline, не end-to-end. Проверен код захвата и паспорта; 181 МБ распакованного архива независимо не пересчитывались и SQL не перезапускался. Верифицировано по всем 22 основным raw JSONL 3100/3100 измеренных refs/видимых aligned контуров (400 fallback CONTROL включены), p95 B и focus пересчитаны. 1,916% max PNG diff по опубликованной equivalence; PNG самостоятельно не сравнивались. 4 ранних GPU harness failures сохранены отдельно, исправлены до матрицы. 

## Итоги сравнения

R1/R2/R3/R4 MEDIUM seed43 STANDARD B wall p95 139,348/96,040/135,743/133,942 мс; focus66,672/18,113/17,561/15,116; long task max104/85/367/320 мс. MEDIUM seed42 LIMITED R1/R2 B154,297/152,033, focus69,397/47,374. LARGE FOCUS B/focus STANDARD R1 30,448/11,567; R2 28,284/8,888; R3 32,812/8,429; R4 29,306/9,723; LIMITED R1 29,401/10,581; R2 60,700/13,996. Replay, SQL вне замеров. На cadence500 60/60 циклов, 1080 camera updates, rAF p95 16,8 мс. MEDIUM интенсивные 200 слотов/30с: R1 76–81, R2 100–102, R3 100, R4 99–100; LOD transitions R2 77–92, без наблюдаемых long tasks, другие max99/98/112 мс; delivered work различается, не чистая скорость API. Presented frames N/A.

**LARGE OVERVIEW — общий алгоритмический блокер.** Паспорт: B 181298115 bytes (≈181 МБ), A 119730620 bytes (≈120 МБ), bounds4480×246784, LOD0/1/2 10240/79872/161792 примитивов. hit.mjs индексирует все клетки 64×64 полного bounding box полилинии; опубликованный статический счётчик 64679329 вставок маршрутов на каждом LOD. Первый R1 STANDARD остановлен ≈77с, renderer PID WS1461809152 bytes; другие конфигурации не завершили открытие за30с, часть повторов упёрлась в page.goto timeout. Не заявлять, что все получили две полноценные пробы. Causal code + failure evidence, не измеренная доля фазы index, не доказанный предел Canvas/GPU. Не исправлять C.2, перенос в LAB-04. Прикладной индекс не графовая СУБД, layout лабораторный и не целевой.

## Lifecycle и fallback

По checks 8×20 циклов, release ресурсов сцены zero. MEDIUM R1/R2/R3/R4 WS residual +25,52/+22,46/+20,85/N/A (Windows baseline failure); LARGE FOCUS +9,68/+8,75/+7,46/+19,26%. Sampled peak <caps, не полный peak, swap N/A, shared pages. R2 MEDIUM JS heap +9,53% после CDP GC при WS +22,46%; не доказанная утечка и не прохождение памяти. LARGE OVERVIEW lifecycle не выполнен из-за gate. 
По четырём raw fallback сериям 8 state invariant comparisons (channel/Cable), реально R2 context attributes, 400/400 CONTROL. R3/R4 startup отказ в LIMITED и runtime context/device loss в STANDARD; startup проверка не сохранение существовавшей GPU сцены. Реальная аппаратная гонка двух init не проверена, stale load проверен; не объявлять production-ready fallback. 

## Решение

R2 Canvas 2D — простой достаточный вариант для локальных сцен и программного пути, INCONCLUSIVE для полного профиля. R1 SVG REJECTED как основной исследованный вариант (точность/эталон сохраняются); R3/R4 REJECTED как основной вариант (стоимость cold/rebuild, long tasks, зависимость GPU). Это ограниченное решение, не невозможность применения в будущем. Не возвращаться к сравнению R1–R4 в TECH-01. Окончательный стек в LAB-06.

GitNexus CRITICAL 144 symbols/63 flows; все сопоставленные пути лабораторные, четыре load receivers и бюджет обхода ограничивают полноту. По diff, коду, raw, build/4 Node test logs, изоляции достаточно для принятия. Docker lab exited0, прежние user IDs healthy, volume сохранён по логам. Локально тесты не повторялись. Corrective не требуется. T-04/T-05 OPEN, lab не merge. Осталось два плановых реализационных эксперимента LAB-04/05, LAB-06 заключение.
