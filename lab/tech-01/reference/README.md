# Воспроизведение SVG reference · LAB-03A-REV-01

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
