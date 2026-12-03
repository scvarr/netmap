# TECH-01 · LAB-01 · CURRENT

База приложения — `1c4f275844b8e1fc00889b4065aed6f4168a6993`. Ветка для экспериментов — `lab/tech-01`. [Принятый контракт LAB-00](https://github.com/scvarr/netmap/blob/7134e9db8fd06d5fdd0562169daeb0af15e826a3/docs/tech-01/00-launch.md). Сценарии используют действующие FastAPI, PostgreSQL и production-сборку React. Лабораторные скрипты не входят в сборку приложения.

## Запуск в PowerShell 7

Из корня репозитория проверить `docker compose ls --all` и `docker ps -a --filter label=com.docker.compose.project=netmap-tech-01`. Имя проекта зарезервировано для этого стенда. Использовать свежий выходной каталог для каждой серии. Генератор пересоздаёт содержимое выделенной `netmap_perf` при каждом профиле. Запускать серии последовательно, одним профилем за раз.

```powershell
docker compose -p netmap-tech-01 -f compose.perf.yaml -f lab/tech-01/compose.lab-01.yaml up -d --build --wait
npm --prefix frontend ci
Push-Location frontend
npx playwright install chromium
Pop-Location
$result = 'lab/tech-01/results/reproduction'
$env:LAB_SCREENSHOTS = "$result/screens"
foreach ($profile in 'PORT_HEAVY', 'LARGE', 'SCOPED', 'MEDIUM', 'SMALL') {
    & lab/tech-01/run-lab.ps1 $profile -Output $result
    if ($LASTEXITCODE) { break }
}
& lab/tech-01/run-lab.ps1 SMALL -Seed 43 -Output $result
& lab/tech-01/run-lab.ps1 PORT_PROBES -Output $result
& lab/tech-01/run-lab.ps1 SMALL_WARM -Output $result
& lab/tech-01/run-lab.ps1 G1 -Output $result
node lab/tech-01/summarize.mjs $result
docker compose -p netmap-tech-01 -f compose.perf.yaml -f lab/tech-01/compose.lab-01.yaml stop
docker compose ls --all
```

Фикстура запускается внутри контейнера после Alembic. Порты привязаны к loopback, UI `15101`, API `18101`. PostgreSQL доступен только на выделенной сети проекта. `netmap-tech-01_lab_pgdata` хранится в Docker Desktop на SSD; тесты G1 используют отдельную БД `netmap_test` на том же выделенном сервере. Пример выборочного запуска без повторного наполнения БД:

```powershell
docker compose -p netmap-tech-01 -f compose.perf.yaml -f lab/tech-01/compose.lab-01.yaml exec -T -e PYTHONPATH=/app perf-backend python /lab/server.py /lab/results/reproduction/SMALL-42.json --diagnostic --cases object-a cable exact group
node frontend/perf/lab-01.mjs "$result/SMALL-42.json" "$result/extra.jsonl" input LIMITED-EMU FOCUS
```

Последняя команда требует, чтобы в БД был загружен именно SMALL с seed 42. Дополнительные параметры Chromium `LAB_VIEWPORT_WIDTH`, `LAB_VIEWPORT_HEIGHT` и `LAB_LATENCY_MS` задают CSS viewport и добавленную браузерную задержку CDP. При 20/100 мс это эмуляция браузерного запроса, а не аппаратно измеренный RTT.

Перед заменой набора скрипт останавливает временные API и UI этого проекта. Одноразовый контейнер наполняет уже мигрированную БД, затем API и UI запускаются снова. Это исключает конфликт TRUNCATE с запросом, который продолжил работу после закрытия Chromium. `SMALL_WARM` повторяет reload, ввод в форму и hide-empty на том же SMALL. `PORT_PROBES` повторяет PORT_HEAVY для группового trace, ограниченного браузера и preview/записи 48 линий. После каждой подтверждённой записи штатный bulk-delete удаляет только что созданные Cable по точным refs. Подготовка и очистка исключены из времени записи.

## Чтение результатов

- Паспорта генератора содержат размеры после записи, UUID, точные пары, membership и SHA-256 сериализованных строк вставки. Время создания строк, назначаемое PostgreSQL, в хеш не входит. Для SMALL карта OVERVIEW одновременно задаёт AREA из 64 объектов. SCOPED добавляет девять независимых копий, сохраняя исходные два объекта и их связи. Это эксперимент внутри implicit workspace CURRENT.
- `server-*.jsonl` содержит раздельные прогревы и HTTP-повторы, код и ошибки, TTFB, время дочитывания, объём и число SQL. `diagnostic` — отдельный in-process проход с SQLAlchemy, профилем Python, этапами FastAPI/Pydantic и JSON, EXPLAIN ANALYZE наиболее дорогих форм SQL. Время cursor включает драйвер, сетевой обмен с PostgreSQL и выполнение запроса, ORM-материализация может продолжаться после cursor. HTTP и диагностические значения получены в разных запусках.
- Браузерные строки содержат Resource Timing, отметки CURRENT и наблюдаемое состояние сцены. Поле `readyFromNavigationMs` в исходных данных означает структурную готовность после появления ожидаемого числа узлов, отметки CURRENT и двух rAF. `exact-pointer-target` проверяет ID DOM-якоря по координатам ввода. `inputToFrameMs` измеряет интервал до callback rAF. Ни одно из этих полей само по себе не подтверждает обработанный выбор или видимый кадр. CONTROL отдельно фиксирует выбор источника коммутации по точному ID, классу состояния и строке источника.
- Быстрые серии содержат 5 прогревов и 50 измерений, ввод — 100 измерений, холодный браузер — 5 независимых экземпляров Chromium. Скрипты сохраняют отказы. Для медленных серий действуют явно записываемые лимиты одного запроса и серии. p95 при неполной выборке не публикуется. Панорамирование и масштабирование измеряются тремя интервалами по 30 секунд.
- `*-probe*`, `*-harness-check*` и `*-smoke*` — исходные проверки лабораторного кода. Их ошибки и замеры хранятся для диагностики и исключаются из статистики итоговых серий.

[Отчёт LAB-01](results/LAB-01/REPORT.md)

## Повторное ревью LAB-01

Для воспроизведения исходного серверного PORT_HEAVY запускайте профиль `PORT_HEAVY` с seed 42. Встроенная команда использует одиночный бюджет 6 с и `--case-budget 0`. Для первого браузерного SMALL OVERVIEW задайте `LAB_BROWSER_SERIES_BUDGET_MS=120000` и выполните `reload DEV OVERVIEW` на загруженном SMALL 42. Полный повтор `SMALL_WARM` использует стандартные 180000 мс. [Реконструкция исходных команд, лимитов и аудит](results/LAB-01/corrective/PROTOCOL.md).

Контрольную сцену запускайте в этом же выделенном Compose-проекте, когда нагрузочные серии завершены.

```powershell
& lab/tech-01/run-lab.ps1 CONTROL -Output lab/tech-01/results/control-reproduction
```

CONTROL заново наполняет только выделенную лабораторную БД. Один проход API проверяет карту AB, ABC и ABCD и exact trace на 32 перехода. Браузер выполняет три наблюдения на карту. Сохраняются JSON фикстуры и ответов API, геометрия и состояние выбора в JSONL и три снимка. Первое наблюдение и последующие наблюдения в одном контексте показываются отдельно без расчёта p95.
