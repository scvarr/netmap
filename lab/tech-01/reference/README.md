# Воспроизведение reference · TECH-01

## GPU-серии LAB-03C.1

Порядок запуска, проверка меток Docker и команды анализа описаны в [отчёте LAB-03C.1](../results/LAB-03C1/REPORT.md). Соберите зависимость стенда командой `npm ci --prefix lab/tech-01/reference` до публикации. Vite и Playwright используются из существующего frontend lockfile. На запущенном стенде выбор `?renderer=R3` включает WebGL2, `?renderer=R4` включает WebGPU. При отказе графического API приложение сообщает причину в поле статуса.

## Парные серии LAB-03B

Из корня репозитория запустите в PowerShell 7 с активным сеансом Windows и установленным по frontend lockfile Playwright Chromium.

При запуске LAB-03B из ветки с LAB-03C.1 сначала выполните `npm ci --prefix lab/tech-01/reference` для сборки общего стенда.

```powershell
$out = 'lab/tech-01/results/LAB-03B-replay'
./lab/tech-01/reference/run-canvas.ps1 -Results $out
node lab/tech-01/reference/compare-canvas.mjs $out | Set-Content -Encoding utf8 "$out/equivalence.json"
node lab/tech-01/reference/summarize.mjs $out | Set-Content -Encoding utf8 "$out/summary.json"
```

Скрипт использует выделенный Compose-проект с подготовленным volume LAB-00, публикует production build стенда, выполняет парные серии последовательно и останавливает свой проект. Для ручного осмотра работающего стенда откройте `/lab-reference/?renderer=R2` для Canvas или `/lab-reference/?renderer=R1` для SVG. [Отчёт LAB-03B](../results/LAB-03B/REPORT.md)

## Историческое воспроизведение LAB-03A-REV-01

Команды ниже предназначены для принятого среза `75fe3d93825179a3b8b887d2b27070a6bcb49df0` в отдельном checkout. Его harness и метрики закреплены исходными артефактами.

Команды выполняются из корня NetMap в PowerShell 7. Используются установленные из frontend lockfile Vite и Playwright Chromium. Запускайте headed-браузер в активном сеансе Windows с одной серией на хосте. Первоначальный R0 и захват ответов API описаны в [историческом отчёте](../results/LAB-03A/REPORT.md). Для REV-01 используются сохранённые там ответы L1 и тот же проект Docker.

```powershell
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$out = 'lab/tech-01/results/LAB-03A/REV-01-replay'
$compose = @('-p', 'netmap-tech-01', '-f', 'compose.perf.yaml',
    '-f', 'lab/tech-01/compose.lab-01.yaml', '-f', 'lab/tech-01/compose.inventory.yaml')
docker compose ls --all
docker ps -a --filter label=com.docker.compose.project=netmap-tech-01
docker volume inspect netmap-tech-01_lab_pgdata --format '{{json .Labels}}'
docker compose @compose up -d --wait --no-build

try {
    ./lab/tech-01/reference/publish-local.ps1 -Results $out -Inputs lab/tech-01/results/LAB-03A
    $b = 'lab/tech-01/reference/browser.mjs'
    node $b AB DEV control $out
    foreach ($name in @('SMALL', 'MEDIUM', 'PORT_HEAVY')) { node $b $name DEV series $out }
    node $b MEDIUM STANDARD-EMU series $out
    node $b PORT_HEAVY LIMITED-EMU series $out
    node $b MEDIUM DEV controls $out
    $env:LAB_VIEWPORT_WIDTH = '1024'
    $env:LAB_VIEWPORT_HEIGHT = '768'
    node $b AB STANDARD-EMU control $out
    $env:LAB_VIEWPORT_WIDTH = '1440'
    $env:LAB_VIEWPORT_HEIGHT = '1000'
    node $b AB DEV control-1440 $out
    Remove-Item Env:LAB_VIEWPORT_WIDTH, Env:LAB_VIEWPORT_HEIGHT
    node $b SMALL DEV motion $out
    node $b MEDIUM DEV motion $out
    node lab/tech-01/reference/summarize.mjs $out | Set-Content -Encoding utf8 "$out/summary.json"
    node --test lab/tech-01/reference/hit.test.mjs lab/tech-01/reference/scene.test.mjs
} finally {
    docker compose @compose stop -t 2
    docker compose ls --all
    docker ps -a --filter label=com.docker.compose.project=netmap-tech-01
    docker ps --filter label=com.docker.compose.project=netmap
    docker volume inspect netmap-tech-01_lab_pgdata --format '{{json .Labels}}'
}
```

Выберите свежий каталог вывода. Публикация создаёт A/B и паспорта из исходных payload, размещает сборку в лабораторном frontend и оставляет страницу по адресу [локального SVG reference](http://127.0.0.1:15101/lab-reference/). Паспорта задают хеш, камеру и допустимый набор примитивов. Проверка A/B сравнивает DOM на всех трёх LOD. [Отчёт REV-01](../results/LAB-03A/REV-01/REPORT.md)
