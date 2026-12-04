# Воспроизведение LAB-04

PowerShell 7, Node.js 24.19.0, зависимости из существующего lockfile frontend, Chromium Playwright 1.58.2 и активный сеанс Windows. Команды выполнять из корня ветки `lab/tech-01`. Требуются прежний лабораторный volume и собранные образы `netmap-tech-01`. Для повторного прогона задать новый каталог. Измерения STANDARD и LIMITED выполнять последовательно без конкурирующих тестов.

## Изоляция, сборка и измерения

```powershell
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$env:NO_COLOR = '1'
$lab = 'lab/tech-01'
$checks = "$lab/compute"
$published = "$lab/results/LAB-04"
$out = "$lab/results/LAB-04-replay"
$stage = Join-Path ([IO.Path]::GetTempPath()) ('netmap-tech-01-compute-' + [guid]::NewGuid())
New-Item -ItemType Directory $out | Out-Null
function Lab {
    docker compose -p netmap-tech-01 -f compose.perf.yaml -f "$lab/compose.lab-01.yaml" -f "$lab/compose.inventory.yaml" @args
}
docker compose ls --all
docker ps -a --filter label=com.docker.compose.project=netmap-tech-01 --format '{{.ID}} {{.Names}} {{json .Labels}}'
docker ps --filter label=com.docker.compose.project=netmap
if ((docker volume inspect netmap-tech-01_lab_pgdata --format '{{index .Labels "com.docker.compose.project"}}') -cne 'netmap-tech-01') {
    throw 'Unexpected laboratory volume owner'
}

# При необходимости установите pinned frontend dependencies и Chromium.
# npm ci --prefix frontend
# node frontend/node_modules/playwright/cli.js install chromium
Copy-Item "$published/LARGE_AREA-payload.json" $out
node "$checks/artifacts.mjs" "$stage/data" $out
node --test "$lab/reference/hit.test.mjs" "$lab/reference/scene.test.mjs"
foreach ($scene in 'MEDIUM42','MEDIUM43','FULL','OVERVIEW','AREA','FOCUS','PORT_HEAVY','AB','ABC','ABCD') {
    node --expose-gc "$checks/check.mjs" "$stage/data" $scene > "$out/oracle-$scene.jsonl"
}
node frontend/node_modules/vite/bin/vite.js build $checks --base ./ --outDir "$stage/site"

try {
    Lab up -d --wait --no-build
    $front = @(docker ps --filter label=com.docker.compose.project=netmap-tech-01 --filter label=com.docker.compose.service=perf-frontend --format '{{.ID}}')
    if ($front.Count -ne 1) { throw 'Expected one laboratory frontend' }
    docker exec $front[0] mkdir -p /usr/share/nginx/html/lab-compute/data
    docker cp "$stage/site/." "$($front[0]):/usr/share/nginx/html/lab-compute"
    docker cp "$stage/data/." "$($front[0]):/usr/share/nginx/html/lab-compute/data"
    node "$checks/browser.mjs" $out STANDARD
    node "$checks/browser.mjs" $out LIMITED
    node "$checks/browser.mjs" $out STANDARD ROUTE-DETAIL RACES
    node "$checks/browser.mjs" $out LIMITED ROUTE-DETAIL RACES
    node "$checks/summarize.mjs" $out > "$out/summary.json"
} finally {
    Lab stop -t 2
    docker compose ls --all
    docker ps -a --filter label=com.docker.compose.project=netmap-tech-01
    docker ps --filter label=com.docker.compose.project=netmap
    docker volume inspect netmap-tech-01_lab_pgdata --format '{{json .Labels}}'
}
```

Для нового захвата AREA из сохранённой лабораторной LARGE seed42 выполните следующие команды внутри `try` после запуска.

```powershell
Lab exec -T perf-backend python /lab/reference/c2-input.py /lab/results/LAB-03C2 LARGE 42 AREA > "$out/LARGE_AREA-payload.json"
node "$checks/artifacts.mjs" "$stage/data" $out
```

Скрипт захвата сверяет membership, пары, каналы и продолжения с SQL. Опубликованный FOCUS и архив LARGE взяты из LAB-03C2. Сборка проверяет SHA-256 распакованного архива и равенство всех списков Cable в 64 восстановленных scoped-партиях. Подготовленные браузерные файлы генерируются во временном каталоге. Ветка содержит проверяемые исходные входы, размеры, хеши и сырые измерения.

## Чтение результатов

- `oracle-*.jsonl` содержит независимые проверки и измерения индекса Node. `i < 0` обозначает прогрев. Прежний LARGE индекс только подсчитан арифметически.
- `browser-*.jsonl` содержит браузерную матрицу, параметры Chromium, фазы открытия, ref для каждого ввода, наблюдаемые LT и выборочные измерения памяти. Можно выполнить адресный прогон, добавив после профиля имя сценария и режим, например `FULLW`, `REVEALM` или `RACES`. Драйвер откажется перезаписывать сырые данные.
- `summary.json` пересчитывается из JSONL и PNG. Используется ближайший ранг процентиля. `null` в сводке означает N/A. Для отсечённых серий сырые пробы остаются доступными без полноценного p95.
