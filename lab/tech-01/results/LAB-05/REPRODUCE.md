# Воспроизведение LAB-05

Нужны PowerShell 7, Node.js 24.19.0, зависимости из `frontend/package-lock.json`, Chromium Playwright 1.58.2 и активная графическая сессия Windows. Используются сохранённый volume `netmap-tech-01_lab_pgdata` с LARGE seed 42 и лабораторные Docker-образы. Все команды запускать из корня ветки `lab/tech-01`. Скрипт проверяет label тома, запускает только `netmap-tech-01`, применяет миграции в существующей команде Compose и останавливает сервисы через `finally`.

```powershell
# При необходимости установите pinned зависимости и браузер.
# npm ci --prefix frontend
# node frontend/node_modules/playwright/cli.js install chromium
./lab/tech-01/integrated/run.ps1 -Out lab/tech-01/results/LAB-05-replay
```

Для адресной проверки при уже развёрнутом лабораторном стенде можно передать драйверу один или несколько аргументов `control journey races readiness background motion lifecycle`. Драйвер сохраняет их в имени JSONL и запрещает перезапись. Профили запускать последовательно на свободном хосте. Сводка читает все `browser-{STANDARD,LIMITED}*.jsonl` в указанном каталоге, поэтому повторные серии хранить отдельно.

```powershell
node lab/tech-01/integrated/browser.mjs lab/tech-01/results/LAB-05-replay STANDARD control races
node lab/tech-01/integrated/summarize.mjs lab/tech-01/results/LAB-05-replay
git diff --cached --check
node .gitnexus/run.cjs analyze --index-only
node .gitnexus/run.cjs detect-changes --scope staged
```

Для адресной проверки packed AABB используйте подготовленный каталог `data` из временного `netmap-tech-01-integrated-*` текущего прогона.

```powershell
$stage = Get-ChildItem ([IO.Path]::GetTempPath()) -Directory -Filter 'netmap-tech-01-integrated-*' |
    Sort-Object CreationTime -Descending | Select-Object -First 1 -ExpandProperty FullName
foreach ($scene in 'OVERVIEW','group-5','FOCUS','AB') {
    node lab/tech-01/compute/check.mjs "$stage/data" $scene
}
```

**Данные.** `passports.json` содержит SHA-256 исходного LARGE snapshot, размеров и производных LAB-04. В браузер передаются только compact OVERVIEW, scoped AREA/FOCUS, MEDIUM42/43 и CONTROL. Серверный scoped AREA из карты и AREA из группы 5 compact snapshot имеют разные наборы объектов. Первый сверяется с SQL через `c2-input.py`, второй входит в браузерный маршрут и сверяется с принятым replay. `live-captures.jsonl` хранит хеши, объём, состав и тайминги двух захватов. Полные тела уже сохранены в предыдущих LAB и проверяются на равенство при новом захвате.

**Браузер.** В CONTROL независимый brute oracle работает с подготовкой reference, а на странице Canvas принимает доверенные pointer events. В JSONL пишутся ожидаемый и наблюдаемый ref, факт выделения и число окрашенных пикселей. PNG показывают репрезентативные видимые состояния. Готовность — проверяемый ref и завершение отправки Canvas с наблюдением через двойной rAF. Тайминги фоновых действий измеряют trusted event → DOM state → двойной rAF отдельно от статуса фонового результата. Прогоны motion содержат callback timestamps и окончания отправки Canvas. Представленные дисплеем кадры имеют значение N/A.

**Сервер и память.** Пять warmup и 50 измерений в каждом из двух файлов `server-*.jsonl`, один инструментированный HTTP endpoint. Клиенты работают через внутренний HTTP в лабораторном backend-контейнере. Сводка использует nearest rank. В памяти суммируются Windows Working Set PID из CDP `SystemInfo.getProcessInfo`. Это может включать общие страницы несколько раз. Снимки после release используют явный CDP GC и задержку стабилизации 1200 мс, симметричные для baseline и финала. Отдельно записываются JS heap страницы, доступный через CDP Worker heap и WDDM GPU dedicated/shared по PID. Пики выборочные. GPU shared и Working Set не суммируются между собой.
