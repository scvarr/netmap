# L1-TRACE-PERF-01 — baseline трассировки

**HISTORICAL · ACCEPTED, PERF-003.** В конкретном пользовательском замере TTFB снизился с 14,80 с до 49,61 мс при сохранении evidence. Методика, конфигурация и сравнительные замеры OPTICAL доступны в [отчёте](https://github.com/scvarr/netmap/blob/848a21f3753ea0974f3d6f9706213f52da5aebad/docs/L1_TRACE_PERF_01.md). Бюджеты G2 определяются по [критериям приёмки](acceptance/ACCEPTANCE.md) после TECH-01.

## Воспроизведение

База сравнения — e12b0549a2e285a64530b54c9bbcc0bace3ef960. Целевой checkout для воспроизведения исторического замера — 848a21f3753ea0974f3d6f9706213f52da5aebad.


В выделенном Compose-проекте `netmap-l1-trace-perf-01` запустить
`test-backend` из checkout базового SHA по `compose.test.yaml`. Скопировать
[скрипт замера](https://github.com/scvarr/netmap/blob/848a21f3753ea0974f3d6f9706213f52da5aebad/perf/l1_trace.py) из целевого checkout в
`/app/perf/l1_trace.py` этого контейнера. Скрипт требует изолированную
`netmap_test` с маркером `NETMAP_TEST_DATABASE=1`.

В первом контейнере выполнить:

```sh
python -m perf.l1_trace --seed --cases /tmp/l1-cases.json --output /tmp/l1-before.json --server http://127.0.0.1:8000
python -m perf.l1_trace --seed-probes-from /tmp/l1-cases.json --cases /tmp/l1-probes.json --output /tmp/l1-probes-before.json
```

Скопировать четыре файла JSON из контейнера. Затем в том же проекте
пересобрать и пересоздать только `test-backend` из целевого checkout
(`up -d --build --wait --no-deps test-backend`). Оставить `test-db` запущенной,
чтобы сохранить данные на tmpfs. Вернуть `l1-cases.json` и `l1-probes.json`
в `/tmp` нового контейнера и выполнить:

```sh
python -m perf.l1_trace --cases /tmp/l1-cases.json --output /tmp/l1-after.json --server http://127.0.0.1:8000
python -m perf.l1_trace --cases /tmp/l1-probes.json --output /tmp/l1-probes-after.json
```

В отчётах сравнить `metrics.status` и `artifact` для каждого сценария.
`artifact_sha256` вычисляется по JSON с упорядоченными ключами объектов
и исходным порядком элементов массивов. Тестовый прогон с очисткой БД
можно выполнять после сохранения отчётов.
