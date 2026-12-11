# Актуальные замечания эксплуатации NetMap

Этот логически единый журнал содержит только **незавершённые** замечания пользователя.
Выполненные записи удаляются после приёмки и слияния соответствующей задачи;
история доступна в Git и документации milestones. Основной план —
[BACKLOG](https://github.com/scvarr/netmap/blob/main/docs/BACKLOG.md), правила ведения — [контракт журнала](chatgpt-journal.md).

Идентификаторы `FN-NNN` уникальны и никогда не выдаются повторно.
Последний выданный номер: **FN-070**. Следующий новый номер — **FN-071**.

## Статусы

- `OPEN` — требуется согласование решения либо остаточная проверка.
- `PLANNED` — решение согласовано, выполнение ещё не принято и не объединено.
- `DEFERRED` — отложено, указаны причина или зависимость.

## Записи

Полные строки хранятся в файлах диапазонов; этот индекс — источник глобального счётчика. Читать адресно. [Исходная редакция до разбиения](https://github.com/scvarr/netmap/blob/762a92745a6772be03c972336857784c71fca2c9/docs/FIELD_NOTES.md).

| Диапазон | Записей | ID и статусы |
| --- | ---: | --- |
| [FN-002–019](FIELD_NOTES-002-019.md) | 11 | FN-002 DEFERRED, FN-004 DEFERRED, FN-011 OPEN, FN-012 OPEN, FN-013 OPEN, FN-014 OPEN, FN-015 OPEN, FN-016 OPEN, FN-017 OPEN, FN-018 OPEN, FN-019 OPEN |
| [FN-020–027](FIELD_NOTES-020-027.md) | 8 | FN-020 OPEN, FN-021 OPEN, FN-022 OPEN, FN-023 OPEN, FN-024 OPEN, FN-025 OPEN, FN-026 OPEN, FN-027 OPEN |
| [FN-028–033](FIELD_NOTES-028-033.md) | 6 | FN-028 OPEN, FN-029 OPEN, FN-030 OPEN, FN-031 DEFERRED, FN-032 OPEN, FN-033 OPEN |
| [FN-034–039](FIELD_NOTES-034-039.md) | 4 | FN-034 OPEN, FN-037 OPEN, FN-038 OPEN, FN-039 OPEN |
| [FN-040–043](FIELD_NOTES-040-043.md) | 4 | FN-040 OPEN, FN-041 OPEN, FN-042 OPEN, FN-043 OPEN |
| [FN-044–046](FIELD_NOTES-044-046.md) | 3 | FN-044 OPEN, FN-045 OPEN, FN-046 OPEN |
| [FN-047–051](FIELD_NOTES-047-051.md) | 4 | FN-047 OPEN, FN-048 DEFERRED, FN-049 OPEN, FN-051 OPEN |
| [FN-052–055](FIELD_NOTES-052-055.md) | 4 | FN-052 OPEN, FN-053 OPEN, FN-054 OPEN, FN-055 DEFERRED |
| [FN-056–062](FIELD_NOTES-056-062.md) | 5 | FN-056 DEFERRED, FN-059 DEFERRED, FN-060 DEFERRED, FN-061 DEFERRED, FN-062 DEFERRED |
| [FN-066](FIELD_NOTES-066.md) | 1 | FN-066 OPEN |
| [FN-067](FIELD_NOTES-067.md) | 1 | FN-067 OPEN |
| [FN-068](FIELD_NOTES-068.md) | 1 | FN-068 OPEN |
| [FN-069](FIELD_NOTES-069.md) | 1 | FN-069 OPEN |
| [FN-070](FIELD_NOTES-070.md) | 1 | FN-070 OPEN |

## Адресация на 11.12.2026

FN-066–069 OPEN и вне R02-04 до отдельного согласования. FN-013/025/037: основная реализация принята, оставить только указанный остаток проверки/копирования, не дублировать задачи. FN-024/053: следующие конструктивные категории; FN-004: BaseTemplate/ModuleTemplate; FN-061/062: исторические риски G1/LAB, отложены до реальных потребителей G2. Остальные записи сохраняют исходный статус, оригинальные наблюдения и нормативную адресацию в [FIELD_NOTES_MAP main](https://github.com/scvarr/netmap/blob/main/docs/acceptance/FIELD_NOTES_MAP.md). Читать диапазоны адресно, не все подряд. Ни одна запись не закрыта без доказательства принятой реализации.
