# R02 · предметные справочники и конструкторы

**11.12.2026.** R01, R02-01, FN-064, R02-02A/B/C/D, R02-03A/B/C/M/D, R02-DOCS-00, R02-04-DOCS — CLOSED/ACCEPTED. R02, G2, T-05 — OPEN. HEAD main: `d581e9709a3ed6b2231eb9587ac18673f55d6938`; функциональная граница — `7ff6ed922cc76cc1fd2ede9f52536602e9aad984`, схема g2_0021 (отчёт агента, не локальный запуск координатора). FN-065 закреплён в AGENTS.md. Удалённая docs/r02-sync-00 отсутствует; подготовка следующей ветки подтверждена пользователем. Удалённая docs/r02-04-autonomous-workspace отсутствует; локальная пересборка GitNexus не подтверждена.

## Активный срез

**R02-04-DOCS CLOSED/ACCEPTED:** [итог](https://github.com/scvarr/netmap/commit/d581e9709a3ed6b2231eb9587ac18673f55d6938). Автономность Workspace закреплена в main. [Согласованное направление архитектуры и UX](R02-04.md). [Новая последовательность R02-04.1–6](https://github.com/scvarr/netmap/blob/main/docs/BACKLOG.md#r02-04--автономное-владение).

**R02-04.1A NOT STARTED; контракт согласован 12.12.2026.** [Контракт и границы](R02-04.md#r02-041a--ownership-foundation--porttype). Сначала серверное владение и PortType, затем .1B (ModulePortType/ModuleBayType/LocationType/Manufacturer), .1C (MountFamily/FormFactor). Рабочая ветка `feat/r02-04-1a-port-type-ownership` ещё не создана. Не начинать .2/.3/UI/.5/.6. UX-направление согласовано, нормативное закрепление и реализация в будущем UI-срезе перед локальными интерфейсами. Точный состав меню и деление .4 уточнить.

## Оставшиеся направления

R02-05 — конструктор оборудования; R02-06 — конструктор плат; R02-07 — административные атрибуты; R02-08 — заготовки; R02-DOCS-01 — итоговая сверка и готовность к R03. FN-066/067/068/069 отдельные OPEN.

## Нормативные источники

[Индекс main](https://github.com/scvarr/netmap/blob/main/docs/README.md): 01-foundation, 02-workspace-access, 03-catalogs/editors, 04-equipment, 08-transactions/audit-retention, 10-portability/import, UX_IA_CONTRACT, технические OPEN и приёмка. Читать адресно.

Сохранить immutable ревизии, независимую identity и применённую конструкцию, require_engineering_write, атомарность, аудит, актуальные полномочия, однократное намерение. Не вводить универсальную Definition, legacy runtime и speculative capabilities. Не смешивать canonical topology, SavedMap, presentation и derived read context. T-01/09/10/36 и SC-08–13 полностью не закрывать; T-05, T-38 и остальные обязательства у реальных потребителей.

[Принятые этапы](ACCEPTED.md) · [Открытые FN](../FIELD_NOTES.md) · [История](../HISTORY.md).
