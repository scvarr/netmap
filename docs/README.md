# Документация NetMap

[Состояние проекта](PROJECT_STATE.md) описывает **CURRENT**, [гейты и последовательность](BACKLOG.md) задают ближайший этап. При работе с системными границами начните с [архитектуры](ARCHITECTURE.md), затем перейдите к затронутому предметному блоку. Рабочие правила закреплены в [AGENTS.md](../AGENTS.md).

## DECIDED TARGET · G2

R02-04-DOCS закрепляет [автономность Workspace](contracts/01-foundation.md#2-области-владения-и-источники-истины) и [независимое наполнение](contracts/03-catalogs.md#наполнение-и-независимое-копирование). [Последовательность реализации](BACKLOG.md#r02-04--автономное-владение).

| Блок | Предметные контракты |
|---|---|
| 01 · Системные границы | [foundation](contracts/01-foundation.md) |
| 02 · Workspace и доступ | [workspace-access](contracts/02-workspace-access.md) |
| 03 · Каталоги и редакторы | [catalogs](contracts/03-catalogs.md) · [editors](contracts/03-editors.md) |
| 04 · Инфраструктура и оборудование | [equipment](contracts/04-equipment.md) · [infrastructure](contracts/04-infrastructure.md) |
| 05 · Коммутация и A/B | [connectivity](contracts/05-connectivity.md) · [pair-editor](contracts/05-pair-editor.md) |
| 06 · Workbench, компоновки и проекция | [layouts](contracts/06-layouts.md) · [projection](contracts/06-projection.md) · [workbench](contracts/06-workbench.md) |
| 07 · Диагностика и trace UX | [diagnostics](contracts/07-diagnostics.md) · [trace-ux](contracts/07-trace-ux.md) |
| 08 · Транзакции, история и аудит | [audit-retention](contracts/08-audit-retention.md) · [transactions](contracts/08-transactions.md) |
| 09 · Планирование | [planning](contracts/09-planning.md) |
| 10 · Переносимость и границы | [boundary](contracts/10-boundary.md) · [import](contracts/10-import.md) · [portability](contracts/10-portability.md) |
| 11 · Эксплуатация и настройки | [operations](contracts/11-operations.md) · [settings-reset](contracts/11-settings-reset.md) |

## Приёмка и OPEN

- Инженерная проверка — [L1](L1_CONNECTIVITY.md), [регрессии G1](acceptance/G1_REGRESSIONS.md), [эталонная сеть](L1_REFERENCE_NETWORK.md).
- Общая библиотека — [начальные типы окончаний и их источники](r02/port-type-presets.md).
- Проверка пользовательского пути — [UX/IA](UX_IA_CONTRACT.md), [команды](acceptance/COMMANDS.md), [сценарии](acceptance/SCENARIOS.md), [критерии G2](acceptance/ACCEPTANCE.md), [адресация FN](acceptance/FIELD_NOTES_MAP.md).
- Профилирование — [baseline PERF-003 и воспроизведение](L1_TRACE_PERF_01.md).
- Технологический контракт — [TECH-01](open/TECH-01.md), оставшиеся вопросы — [OPEN](OPEN_DECISIONS.md).
- **HISTORICAL** — [архив по Git SHA](ARCHIVE.md) для проверки происхождения и принятой ранее реализации.
