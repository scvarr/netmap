# Воспроизведение LAB-03A

Команды выполняются из корня NetMap в PowerShell 7. Используются production Docker-образы с закреплёнными зависимостями и установленный из frontend lockfile Playwright Chromium. Браузер запускается headed в активном сеансе Windows, основная серия использует 1920×1080 при DPI 1. Во время замеров держите одну серию на хосте. Сырые результаты каждого нового прогона складывайте в свежий подкаталог `lab/tech-01/results`.

## Изоляция, CURRENT и scoped L1

```powershell
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$out = 'lab/tech-01/results/LAB-03A-replay'
$compose = @('-p', 'netmap-tech-01', '-f', 'compose.perf.yaml',
    '-f', 'lab/tech-01/compose.lab-01.yaml', '-f', 'lab/tech-01/compose.inventory.yaml')
docker compose ls --all
docker ps -a --filter label=com.docker.compose.project=netmap-tech-01
docker volume inspect netmap-tech-01_lab_pgdata --format '{{json .Labels}}'
git diff 132f28d6fc429e0203fbdda70f9e7966ff967be6 -- frontend app Dockerfile compose.perf.yaml
docker compose @compose build
docker compose @compose up -d --wait
./lab/tech-01/reference/acquire.ps1 -Output $out
./lab/tech-01/reference/publish-local.ps1 -Results $out
```

Команда `git diff` должна вернуть пустой результат. `acquire.ps1` сохраняет новые ответы API, проверяет checksums fixture перед сменой набора и использует существующие браузерные сценарии R0. Для R0 размер warm серии заранее сокращён до 5+5, motion до 1×30 с на SMALL и MEDIUM. Для replay по сохранённому L1 без повторной загрузки fixture используйте `publish-local.ps1` с каталогом копий `*-payload.json`, `control-fixture.json` и `control-api.json`. Совпадение паспортов можно проверить с `git diff --no-index`. Страница после публикации доступна на [лабораторном loopback](http://127.0.0.1:15101/lab-reference/).

## SVG, CONTROL и сводка

```powershell
$b = 'lab/tech-01/reference/browser.mjs'
node $b AB DEV control $out
node $b SMALL DEV motion $out
node $b MEDIUM DEV motion $out
foreach ($name in @('SMALL', 'MEDIUM', 'PORT_HEAVY')) { node $b $name DEV series $out }
node $b MEDIUM STANDARD-EMU series $out
node $b PORT_HEAVY LIMITED-EMU series $out
node $b SMALL DEV cold $out
node $b MEDIUM DEV trace $out
node $b MEDIUM DEV controls $out
$env:LAB_VIEWPORT_WIDTH = '1024'
$env:LAB_VIEWPORT_HEIGHT = '768'
node $b AB STANDARD-EMU control $out
$env:LAB_VIEWPORT_WIDTH = '1440'
$env:LAB_VIEWPORT_HEIGHT = '1000'
node $b AB DEV control-1440 $out
Remove-Item Env:LAB_VIEWPORT_WIDTH, Env:LAB_VIEWPORT_HEIGHT
node lab/tech-01/reference/summarize.mjs $out | Set-Content -Encoding utf8 "$out/summary.json"
node --test lab/tech-01/reference/hit.test.mjs
docker compose @compose stop -t 2
docker compose ls --all
docker ps -a --filter label=com.docker.compose.project=netmap-tech-01
docker ps --filter label=com.docker.compose.project=netmap
docker volume inspect netmap-tech-01_lab_pgdata --format '{{json .Labels}}'
```

`artifacts.mjs` воспроизводит payload и производные сцены по файлам raw. A — сериализованная сцена, загружаемая и разбираемая один раз перед серией. B — JSON ответа scoped L1, из которого создаётся та же сцена. Паспорта задают хеш, камеры и видимый состав на трёх LOD. CSS содержит параметры SVG-отрисовки по типам примитивов. Raw motion хранит rAF timestamps и данные камеры. A/B используют тот же oracle, browser action, viewport и renderer. См. [отчёт](../results/LAB-03A/REPORT.md).
