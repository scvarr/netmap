# ChatGPT — GitNexus на Windows

[Основной контракт](chatgpt.md) · [исходная редакция](https://github.com/scvarr/netmap/blob/762a92745a6772be03c972336857784c71fca2c9/docs/chatgpt.md)

## Эксплуатация GitNexus на Windows

Подтверждённый инцидент 25.11.2026 (C-CAP-01-03B, база
`dcec60409da44b79eee42dc8be169341824103ab`, итог
`0be809b639a39748782768b06f322d214812e65d`):

- GitNexus 1.6.13-rc.255, Node.js 24.19.0, LadybugDB 0.22.0,
  buffer pool 4 GiB, DirectML. CMD и PowerShell получают одинаковые
  переменные. Самостоятельный CLI воспроизводил зависание
  `detect-changes` на непустом diff даже после перестроения индекса.
  Простой Cypher, пустой diff и адресный impact завершались.
- V8 CPU profile локализовал вычисления в
  `findBrokenKeywordCalls → definitionIndex → walkPythonScopes`.
  В `pushChildren` распространение `...extra` после полей дочернего
  узла перезаписывает их родительским `entry` при обработке
  составных Python targets. Это вызывает бесконечный обход AST.
- Подтверждённый локальный hotfix установленного пакета:
  `dist/core/ingestion/languages/python/type-imports.js`
  (под `E:\Program files\nvm\v24.19.0\node_modules\gitnexus`).
  Заменена ровно одна строка:

  ```javascript
  push({ node: children[i], scope, flags, depth: depth + 1, ...extra });
  ```

  на:

  ```javascript
  push({ node: children[i], scope, flags, depth: depth + 1, kind: extra?.kind, statement: extra?.statement });
  ```

  Резервная копия — `%TEMP%\gitnexus-type-imports.js.bak`.
  Проверка сигнатур не отключена. После исправления команда
  `gitnexus detect-changes --scope compare --base-ref main --repo .`
  завершилась: 27 файлов, 142 символа, 62 execution flows, risk critical.
  Это результат инструмента, не приёмка milestone.
  При обновлении пакета hotfix может исчезнуть; сначала проверить
  upstream-код и воспроизводимость, не накатывать замену вслепую.
  Изменение установленного кода может инвалидировать analyzer runner identity.
  Upstream issue по решению пользователя не создаётся.
- Отдельно Shared Store выдавал `Graph slot belongs to another repository`
  при публикации и `EPERM` при rename, с fallback на приватный граф.
  Регистронезависимость путей Windows в проверке публикации —
  вероятная, но не доказанная причина первой ошибки.
  Согласовано отключение через `GITNEXUS_SHARED_STORE=off`
  (подтверждено в исходнике установленного тега). При следующем analyze
  зарегистрированный shared checkout возвращается в локальную
  `.gitnexus`; старый shared slot сохраняется. Не удалять индексы,
  embeddings, evidence и не применять clean/GC без отдельной необходимости.
  Переход подтверждён: `setx GITNEXUS_SHARED_STORE off`,
  `set GITNEXUS_SHARED_STORE=off`, `gitnexus analyze --index-only`.
  Полная перестройка локального индекса заняла 211,5 с; причины —
  устаревшая provenance/parser, schema и runner identity. Индекс на
  `0be809b639a39748782768b06f322d214812e65d`: 16908 узлов,
  59059 рёбер, 472 кластера, 2195 flows. Старый shared store не удалён.
- Рабочие переменные: `GITNEXUS_EMBEDDING_DEVICE=dml`,
  `GITNEXUS_LBUG_BUFFER_POOL_SIZE=4294967296`,
  `GITNEXUS_MAX_ENTRY_POINT_CANDIDATES=2000`,
  `GITNEXUS_MAX_PROCESSES=4000`,
  `GITNEXUS_MAX_PROCESS_BRANCHING=8`,
  `GITNEXUS_MAX_PROCESS_TRACE_DEPTH=10`.
  Явно передавать их и `GITNEXUS_SHARED_STORE=off` в
  `[mcp_servers.gitnexus.env]`; после изменения полностью перезапустить
  Codex. Не тратить сессию coding agent на диагностику инфраструктуры,
  если достаточно автономного CLI.
- Подтверждённая конфигурация MCP для NVM Windows:

  ```toml
  [mcp_servers.gitnexus]
  command = 'C:\nvm4w\nodejs\gitnexus.cmd'
  args = ["mcp"]

  [mcp_servers.gitnexus.env]
  GITNEXUS_EMBEDDING_DEVICE = "dml"
  GITNEXUS_LBUG_BUFFER_POOL_SIZE = "4294967296"
  GITNEXUS_MAX_ENTRY_POINT_CANDIDATES = "2000"
  GITNEXUS_MAX_PROCESSES = "4000"
  GITNEXUS_MAX_PROCESS_BRANCHING = "8"
  GITNEXUS_MAX_PROCESS_TRACE_DEPTH = "10"
  GITNEXUS_SHARED_STORE = "off"
  ```

  Не использовать устаревший `C:\Users\infarh\AppData\Roaming\npm\gitnexus.cmd`:
  MCP с ним сообщал несовместимость формата LadybugDB (граф 49,
  runtime 43). После исправления пути MCP подтвердил `current` на HEAD,
  `context` для `ModuleTemplateReview` (`epistemic: exact`, часть ссылок
  `unverified`) и полный `detect_changes` относительно main: 27 файлов,
  142 символа, 62 процесса, 11 разделов документации, CRITICAL;
  проверка несовместимых вызовов выполнена, без partial/truncated.
  Это подтверждение работоспособности CLI/MCP, не приёмка 03B.
- Полную индексацию предпочтительно выполнять пользователю вручную
  после merge перед следующим milestone; длительность полного rebuild
  не считать длительностью штатного incremental analyze. Агент использует
  готовый индекс, проверяет его актуальность и выполняет обязательный
  `detect_changes` перед коммитом согласно AGENTS.md. Если необходима
  длительная актуализация, запросить её у пользователя, не повторять
  прерываемые analyze. Не считать устаревший граф актуальным.
- При повторном зависании ограничить один диагностический запуск,
  использовать адресные проверки и при необходимости CPU profile;
  не повторять механически переиндексацию или MCP/CLI с тем же сбоем.
  Недоступный или неполный результат не считать PASS.

