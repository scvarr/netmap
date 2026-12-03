# Воспроизведение LAB-03C.2

PowerShell 7, Windows с активным графическим сеансом, Chromium из существующего frontend Playwright lockfile, DPR 1, 1920×1080, русский интерфейс. Выполнять серии последовательно. STANDARD-EMU — CDP CPU ×4. LIMITED-EMU — тот же CPU ×4 и Chromium `--disable-gpu`. Конкретный драйвер, версия и доступность API записываются в JSONL.

Из корня репозитория подготовить выделенный Compose-проект с уже созданным `netmap-tech-01_lab_pgdata`. Генерация fixture сбрасывает **лабораторную** БД. Сначала проверить метки Docker и выбрать новый вывод под `lab/tech-01/results/`.

```powershell
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$out = 'lab/tech-01/results/LAB-03C2-replay'
$mount = '/lab/results/LAB-03C2-replay'
New-Item -ItemType Directory $out | Out-Null
function Lab {
    docker compose -p netmap-tech-01 -f compose.perf.yaml -f lab/tech-01/compose.lab-01.yaml -f lab/tech-01/compose.inventory.yaml @args
}
docker compose ls --all
docker ps -a --filter label=com.docker.compose.project=netmap-tech-01 --format '{{.ID}} {{.Names}} {{json .Labels}}'
docker ps --filter label=com.docker.compose.project=netmap
if ((docker volume inspect netmap-tech-01_lab_pgdata --format '{{index .Labels "com.docker.compose.project"}}') -cne 'netmap-tech-01') {
    throw 'Unexpected laboratory volume owner'
}
npm ci --prefix lab/tech-01/reference
try {
    Lab up -d --wait --no-build
    Lab exec -T perf-backend python /lab/fixture.py MEDIUM --seed 43 > "$out/MEDIUM-43.json"
    Lab exec -T perf-backend python /lab/reference/c2-input.py $mount MEDIUM 43 AREA > "$out/MEDIUM-payload.json"
    Lab exec -T perf-backend python /lab/fixture.py LARGE --seed 42 > "$out/LARGE-42.json"
    Lab exec -T perf-backend python /lab/reference/c2-input.py $mount LARGE 42 FOCUS > "$out/LARGE_FOCUS-payload.json"
    Lab exec -T perf-backend python /lab/reference/c2-input.py $mount LARGE 42 OVERVIEW > "$out/LARGE_OVERVIEW-payload.json"
    ./lab/tech-01/reference/publish-local.ps1 -Results $out -C2 $out
    ./lab/tech-01/reference/run-c2.ps1 -Results $out -Stages correctness,scale,motion,lifecycle
    ./lab/tech-01/reference/run-c2.ps1 -Results $out -Stages fallback -Fallback R2
    node lab/tech-01/reference/summarize.mjs $out > "$out/summary.json"
    node lab/tech-01/reference/summarize-c2.mjs $out > "$out/checks.json"
    node --test lab/tech-01/reference/hit.test.mjs lab/tech-01/reference/scene.test.mjs
} finally {
    Lab stop -t 2
    docker compose ls --all
    docker ps -a --filter label=com.docker.compose.project=netmap-tech-01
    docker ps --filter label=com.docker.compose.project=netmap
    docker volume inspect netmap-tech-01_lab_pgdata --format '{{json .Labels}}'
}
```

[Скрипт подготовки](../../reference/c2-input.py) использует существующий scoped L1. Для OVERVIEW берёт membership из SavedMap через SQL, группирует связанные объекты независимо от их расположения и строит максимум 64 объекта в одном запросе. Объединение проверяется по полному набору точек, cable pairs и продолжений из SQL. Артефакт содержит каждую фактическую область запроса и SHA-256 HTTP-ответа, checksum canonical rows и checksum объединённого тела. Массивы ответа объединяются только после совпадения заголовков проекции. Границы областей в интерфейсе могут отличаться от границ партий. Изолированная БД остаётся на LARGE до остановки.

Для renderer-only replay доступны [MEDIUM](MEDIUM-payload.json), [LARGE FOCUS](LARGE_FOCUS-payload.json), [LARGE OVERVIEW](LARGE_OVERVIEW-payload.json.gz). Их можно положить в новый каталог результатов и пропустить генерацию/захват, передав этот каталог в `-C2`. Декомпрессия OVERVIEW выполняется на стадии сборки артефактов. Браузер получает статический replay с локального nginx. A читает подготовленную сцену, B выполняет подготовку в браузере. В MEDIUM A работает с заранее разобранным объектом, в LARGE OVERVIEW A включает чтение и разбор статического снимка сцены. Эти фазы указаны в raw.

Отдельный прогон из того же каталога запускается командой `$env:LAB_C2 = '1'; node lab/tech-01/reference/browser.mjs MEDIUM STANDARD-EMU series $out R2`. Исходные AB/ABC/ABCD и PORT_HEAVY взяты из LAB-03A. `MEDIUM_BASE` — baseline seed42, `MEDIUM` — seed43. В raw сохраняются длительности и ошибки отдельных проб, реальные graphics flags, наблюдаемые refs, PNG-проверки, запросы replay и пороги отсечения. Наблюдаемые rAF callback и синхронные затраты CPU сохраняются отдельно от физического представления кадров.
## Сборка статической проверки LARGE OVERVIEW

Из каталога, который напечатал `publish-local.ps1`, взять `data/LARGE_OVERVIEW-A.json`. Для каждого уровня передать подготовленную сцену в `visible(scene, {face: 'FRONT', temporary: false, level})` из `scene.mjs`. Сложить площади ограничивающих прямоугольников в ячейках 64×64 по каждому видимому пути с pick/blocker, включая добавленные индексом 5 единиц с каждой стороны. Счётчик относится к ссылкам, а не к уникальным ячейкам или пикселям. Реализация расчёта воспроизводит арифметику `hit.mjs`, память для самого индекса ей не нужна.

```powershell
node lab/tech-01/reference/verify-c2.mjs $out > "$out/equivalence.json"
```

Сверка браузерных evidence сравнивает хеши видимой сцены, counts и камеру по парным условиям, проверяет refs и пиксельные контуры для каждого успешного измеренного выбора и даёт сравнение парных итоговых PNG при одинаковом входе.
