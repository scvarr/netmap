# NetMap G2 — точка входа координатора

**Актуально · 2026-12-02.** G1 CLOSED/ACCEPTED; G2 OPEN. AUD-01–11, контрольный аудит и AUD-12 CLOSED/ACCEPTED. G2-DOCS-01 CLOSED/ACCEPTED, merge/push подтверждены: main `1c4f275844b8e1fc00889b4065aed6f4168a6993`. TECH-01 согласован, не начат, стек не выбран. При новом чате проверять HEAD обеих веток.

## Источники и порядок чтения

Единственный действующий нормативный комплект целевого G2 после переноса — актуальный main. Служебная ветка не является второй нормативной системой.

1. [AGENTS.md](https://github.com/scvarr/netmap/blob/main/AGENTS.md), [chatgpt.md](../chatgpt.md), [индекс документации main](https://github.com/scvarr/netmap/blob/main/docs/README.md).
2. [PROJECT_STATE](https://github.com/scvarr/netmap/blob/main/docs/PROJECT_STATE.md), [BACKLOG](https://github.com/scvarr/netmap/blob/main/docs/BACKLOG.md), [ARCHITECTURE](https://github.com/scvarr/netmap/blob/main/docs/ARCHITECTURE.md).
3. По задаче — предметные контракты, критерии приёмки, регрессии G1, команды, сценарии и технические OPEN через индекс main. [TECH-01](https://github.com/scvarr/netmap/blob/main/docs/open/TECH-01.md) — согласованный контракт будущего исследования, не выбор стека.
4. [FIELD_NOTES](../FIELD_NOTES.md) — единственный актуальный журнал. [Адресация FN в main](https://github.com/scvarr/netmap/blob/main/docs/acceptance/FIELD_NOTES_MAP.md) — критерии и зафиксированный срез переноса, не второй журнал.

## Следующий этап: предварительная декомпозиция G2

[Рабочий индекс предварительной декомпозиции](../g2-decomposition/README.md) — DEC-00–06 ACCEPTED; DEC-07 PROPOSED, после его принятия — завершить предварительную декомпозицию и согласовать запуск TECH-01 (LAB-00) в новом чате. Это служебный план, не нормативный контракт.

Определить логические границы компонентов, зависимости и предварительные семейства bounded milestones по принятому контракту. Адресовать 135 команд, 73 сценария, 58 групп технических OPEN, применимые инженерные регрессии, IA/PERF, PORT/OPS и 49 FN исходного среза (41 OPEN, 8 DEFERRED; актуальность сверять с журналом). Не менять статусы FN по проектному плану. Не повторять глобальный аудит, не выбирать стек, не начинать application code или эксперименты. Не утверждать окончательные границы зависимых от стека milestones до TECH-01.

Последовательность: предварительная декомпозиция → TECH-01 → принятие стека и уточнение milestones → линейная реализация G2. Новый Workbench с нуля после TECH-01; существующий клиент CURRENT/baseline. Серверный стек не предрешён. Один активный этап за раз.

G2-DOCS-01 принят после внешнего ревью исходного SHA `7190031c0ccb82ec4a4dd37e4608e872cce69bcb` и corrective DOC-01–03. [Итоговый diff](https://github.com/scvarr/netmap/compare/848a21f3753ea0974f3d6f9706213f52da5aebad...1c4f275844b8e1fc00889b4065aed6f4168a6993). Изменения только документационные. Формулировки в PROJECT_STATE/BACKLOG о предстоящей приёмке переноса отражают состояние до merge; факт закрытия подтверждён HEAD main.

## HISTORICAL

[Архив main](https://github.com/scvarr/netmap/blob/main/docs/ARCHIVE.md) ведёт к принятому синтезу, 43 CA (39 RESOLVED, 4 NOT APPLICABLE), 82 замещениям, исходному аудиту и свидетельствам G1. [Срез служебной ветки перед переносом](https://github.com/scvarr/netmap/tree/b2c0a8fae185462fa1dff77cf1138aead3b5bcf6/docs/ux-v2-audit). Содержимое source/, decisions/, synthesis/ и прежние индексы являются историей, включая указания о предстоящем переносе. Читать только при конкретной необходимости; не переписывать исторические документы.

Новые рабочие материалы вести компактно, тематически; обновлять короткую точку входа вместо накопления recovery-блоков. Не выполнять merge/cherry-pick служебной ветки в main.
