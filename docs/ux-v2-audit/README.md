# UX v2 — навигация контрольного аудита AUD-01–11

Дата первичного прохода: 2026-11-29. Обновление: 2026-11-30. Статус: **OPEN — повторная оценка реестра выполнена; полное повторное покрытие не подтверждено**.

Этот каталог — рабочие материалы координатора, не новый продуктовый контракт и не дорожная карта. Исходный документ сохранён как база первичного аудита; нормативные согласованные поправки — [DECISIONS.md](DECISIONS.md). Не переносить служебную ветку в main. AUD-12 и реализацию не начинать до закрытия контрольного аудита.

## Зафиксированная база

- main: `848a21f3753ea0974f3d6f9706213f52da5aebad`.
- Служебная ветка до создания индекса: `4a2b83ea419571065d5a2faeefa27281cc5dd2a9`.
- Исходник: [UX_V2_WORKBENCH_DESIGN.md](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md), blob `23cdba405e5d57f7f81c06d93265ccc5227f54de`, 349370 символов, 622246 байт UTF-8, 1510 строк при split по LF (включая пустой элемент после завершающего LF).
- Индекс построен автоматически по фактическим заголовкам; проверка размера с метаданными GitHub совпала. Индексация не доказывает смысловую проверку. Ссылки привязаны к неизменяемому коммиту, а не движущейся ветке.

| Документ | Blob SHA |
|---|---|
| [AGENTS.md](https://github.com/scvarr/netmap/blob/848a21f3753ea0974f3d6f9706213f52da5aebad/AGENTS.md) | `2370b823b7b5d1e89f97ce012a9ceb92a58397e3` |
| [docs/PROJECT_STATE.md](https://github.com/scvarr/netmap/blob/848a21f3753ea0974f3d6f9706213f52da5aebad/docs/PROJECT_STATE.md) | `d5461805dc57534e341edbf2b8afb403595c31a9` |
| [docs/BACKLOG.md](https://github.com/scvarr/netmap/blob/848a21f3753ea0974f3d6f9706213f52da5aebad/docs/BACKLOG.md) | `029dd4a3f85854fd553d702a0aaf6fd548ff3e65` |
| [docs/ARCHITECTURE.md](https://github.com/scvarr/netmap/blob/848a21f3753ea0974f3d6f9706213f52da5aebad/docs/ARCHITECTURE.md) | `659f932f506647acde4ff1ffb00491bd4e6d0d1d` |
| [docs/OPEN_DECISIONS.md](https://github.com/scvarr/netmap/blob/848a21f3753ea0974f3d6f9706213f52da5aebad/docs/OPEN_DECISIONS.md) | `83a4911843809db2a67f727e6552b5c43e404e1f` |
| [docs/UX_IA_CONTRACT.md](https://github.com/scvarr/netmap/blob/848a21f3753ea0974f3d6f9706213f52da5aebad/docs/UX_IA_CONTRACT.md) | `d2deb6210c6bca157cf76dc0347217b495acb45d` |
| [docs/L1_REFERENCE_NETWORK.md](https://github.com/scvarr/netmap/blob/848a21f3753ea0974f3d6f9706213f52da5aebad/docs/L1_REFERENCE_NETWORK.md) | `0068c38a6a24cbf159f302a7e27e8fed5625730b` |
| [docs/chatgpt.md](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/chatgpt.md) | `a3e9966701fab1b10f0154d1bd2ae3a10b31fb50` |
| [docs/FIELD_NOTES.md](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/FIELD_NOTES.md) | `7b7c833b560be54e6a82b208e11bf04629fe801f` |
| [docs/UX_V2_WORKBENCH_DESIGN.md](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md) | `23cdba405e5d57f7f81c06d93265ccc5227f54de` |

## Организация дальнейшей работы

- [README.md](README.md) — навигация и база (этот файл).
- [COVERAGE.md](COVERAGE.md) — подтверждённое покрытие чтения и проверок, точка восстановления.
- [FINDINGS.md](FINDINGS.md) — единый реестр: 43 записи (30 исходных и 13 новых), актуальные статусы в разделе повторного прохода; предыдущая сводка сохранена как история.
- [DECISIONS.md](DECISIONS.md) — явно согласованные нормативные поправки, действующие в указанных границах вместо отменённых формулировок исходника.
- [SOURCES.md](SOURCES.md) — проверенные внешние источники и применимость к конкретным инвариантам.
- Источник решений — исходный документ и последующие явно согласованные поправки; индекс не заменяет их. Старые формулировки не объявлять отменёнными автоматически: требуется проверить явную замену или противоречие.
- Первичная проверка всех AUD и междокументных стыков предшествует согласованию исправлений. Технические OPEN не считать дефектами без обоснования.

## Дерево исходного документа

Диапазон каждого заголовка заканчивается перед следующим заголовком любого уровня; дочерние разделы перечислены отдельно. Включены ранняя история, реестры, итоговые сверки и точки продолжения.

- [UX v2 — проектирование пользовательских процессов NetMap — L1–6](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1-L6)
  - [Цель и способ работы — L7–12](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L7-L12)
  - [Исходные контракты — L13–25](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L13-L25)
  - [Маршрут обсуждения — L26–40](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L26-L40)
  - [Формат проработки каждого процесса — L41–51](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L41-L51)
  - [Входной материал по интерфейсу — не утверждённый контракт — L52–55](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L52-L55)
  - [01. Первичная инициализация — L56–63](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L56-L63)
    - [UXV2-01-01 — первичная аутентификация — L64–67](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L64-L67)
    - [UXV2-01-02 — начальный пароль и восстановление доступа — L68–73](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L68-L73)
    - [UXV2-01-03 — серверный сброс административного пароля — L74–79](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L74-L79)
    - [UXV2-01-04 — первый рабочий экран и единая рабочая среда — L80–85](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L80-L85)
    - [UXV2-01-05 — самостоятельные библиотеки и справочники — L86–91](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L86-L91)
  - [02. Начало работы — L92–93](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L92-L93)
    - [UXV2-02-01 — рабочая область, топология и компоновки — L94–101](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L94-L101)
    - [UXV2-02-02 — многопользовательское дополнение общей инфраструктуры — L102–113](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L102-L113)
    - [UXV2-02-03 — неполные сведения и внешние границы — L114–119](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L114-L119)
    - [UXV2-02-04 — первый вход в рабочую область — L120–123](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L120-L123)
  - [03. Описание инфраструктуры — L124–125](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L124-L125)
    - [UXV2-03-01 — карта как основная рабочая поверхность — L126–133](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L126-L133)
    - [UXV2-03-02 — автоматическая схематическая компоновка — L134–139](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L134-L139)
    - [UXV2-03-03 — вместимость Location и геометрия оборудования — L140–147](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L140-L147)
    - [UXV2-03-04 — рекурсивная автоматическая компоновка Location — L148–155](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L148-L155)
    - [UXV2-03-05 — форм-факторы и геометрия шаблонов — L156–161](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L156-L161)
    - [UXV2-03-06 — неизменность форм-фактора и исправление ошибок — L162–169](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L162-L169)
    - [UXV2-03-07 — общая геометрическая основа оборудования и монтажных мест — L170–175](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L170-L175)
    - [UXV2-03-08 — занятие нескольких монтажных позиций — L176–181](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L176-L181)
    - [UXV2-03-09 — совместимость и физический порядок монтажных позиций — L182–189](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L182-L189)
    - [UXV2-03-10 — заготовки структуры местоположений — L190–199](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L190-L199)
    - [UXV2-03-11 — универсальное создание местоположений — L200–205](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L200-L205)
    - [UXV2-03-12 — индивидуальное создание оборудования — L206–211](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L206-L211)
    - [UXV2-03-13 — создание одного объекта и продолжение описания — L212–217](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L212-L217)
    - [UXV2-03-14 — дополнительные административные атрибуты — L218–225](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L218-L225)
    - [UXV2-03-15 — жизненный цикл дополнительных атрибутов — L226–233](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L226-L233)
  - [04. Физическая сборка — L234–235](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L234-L235)
    - [UXV2-04-01 — рабочие поверхности объекта и контекстная установка компонентов — L236–241](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L236-L241)
    - [UXV2-04-02 — индивидуальная и массовая установка компонентов — L242–247](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L242-L247)
    - [UXV2-04-03 — активный инструмент внешней коммутации — L248–253](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L248-L253)
    - [UXV2-04-04 — массовая внешняя коммутация как расширение общего инструмента — L254–259](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L254-L259)
    - [UXV2-04-05 — общий UX коммутации при различной принадлежности данных — L260–263](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L260-L263)
    - [UXV2-04-06 — внутренняя разводка экземпляра и переиспользуемые заготовки — L264–271](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L264-L271)
    - [UXV2-04-07 — универсальные заготовки внутренней разводки — L272–279](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L272-L279)
    - [UXV2-04-08 — сохранение действующего принципа FRONT/REAR — L280–285](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L280-L285)
    - [UXV2-04-09 — независимая навигация и временное представление удалённого объекта — L286–293](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L286-L293)
    - [UXV2-04-10 — фокусная графическая коммутация двух объектов — L294–297](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L294-L297)
    - [UXV2-04-11 — общий редактор A/B с графическим и табличным представлениями — L298–305](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L298-L305)
  - [05. Представление сети — L306–307](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L306-L307)
    - [UXV2-05-01 — автоматические маршруты и отображение кабелей по контексту — L308–315](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L308-L315)
    - [UXV2-05-02 — разнесение повторных проходов и пограничные порталы — L316–323](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L316-L323)
    - [UXV2-05-03 — работа с кабелями от окончаний и через полноценную таблицу — L324–335](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L324-L335)
    - [UXV2-05-04 — семантическая детализация независимо от структурного сворачивания — L336–341](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L336-L341)
    - [UXV2-06-01 — фокусное представление результата трассировки — L342–349](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L342-L349)
    - [UXV2-06-02 — переход от диагностики к инженерной операции — L350–355](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L350-L355)
    - [UXV2-06-03 — общее представление групповой трассировки и выбор маршрутов — L356–363](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L356-L363)
    - [UXV2-06-04 — пошаговый просмотр трассы на общей карте и в фокусном представлении — L364–369](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L364-L369)
    - [UXV2-06-05 — контекстный запуск трассировки и выбор назначения — L370–377](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L370-L377)
  - [07. Изменения и обслуживание инфраструктуры — L378–379](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L378-L379)
    - [UXV2-07-01 — перемещение оборудования независимо от коммутации — L380–389](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L380-L389)
    - [UXV2-07-02 — обслуживание кабелей без отдельной операции замены — L390–401](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L390-L401)
    - [UXV2-07-03 — удаление оборудования — L402–409](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L402-L409)
    - [UXV2-07-04 — отмена и повтор действий (Undo/Redo) — L410–427](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L410-L427)
    - [UXV2-07-05 — корзина и визуализация удалённого оборудования — L428–439](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L428-L439)
  - [08. Совместная работа и управление данными — L440–443](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L440-L443)
    - [UXV2-08-01 — жизненный цикл и передача блокировок — L444–451](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L444-L451)
    - [UXV2-08-02 — централизованные настройки приложения — L452–461](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L452-L461)
    - [UXV2-08-03 — модель полномочий — L462–469](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L462-L469)
  - [Реестр согласованных решений — L470–531](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L470-L531)
  - [Сквозной аудит проектирования — 2026-11-27 — L532–535](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L532-L535)
    - [Незавершённые направления — L536–552](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L536-L552)
    - [Согласованный порядок оставшегося проектирования — L553–565](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L553-L565)
    - [AUD-01.1 — обязательный объём G2 — L566–575](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L566-L575)
    - [AUD-01.2 — политика архитектурного перехода — L576–579](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L576-L579)
    - [AUD-01.3 — переход без переноса тестовых данных — L580–585](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L580-L585)
    - [AUD-01.4 — регрессионные гарантии G1 — L586–591](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L586-L591)
    - [AUD-01.5 — итоговый архитектурный ориентир — L592–604](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L592-L604)
    - [Контроль AUD-01 — L605–616](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L605-L616)
    - [AUD-02.1 — общая карта и состав компоновок — L617–632](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L617-L632)
    - [AUD-02.2 — жизненный цикл компоновок — L633–638](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L633-L638)
    - [AUD-02.3 — общие и персональные компоновки — L639–646](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L639-L646)
    - [AUD-02.4 — жизненный цикл Workspace — L647–656](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L647-L656)
    - [AUD-02.5 — рабочий контекст и сохранение состояния — L657–664](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L657-L664)
    - [Контроль AUD-02 — L665–676](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L665-L676)
    - [AUD-03.1 — организация библиотек и справочников — L677–682](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L677-L682)
    - [AUD-03.2 — жизненный цикл конструктивных шаблонов и ревизий — L683–692](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L683-L692)
    - [AUD-03.3 — редакторы оборудования и компонентов — L693–708](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L693-L708)
    - [AUD-03.4 — типы портов и матрица совместимости — L709–716](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L709-L716)
    - [AUD-03.5 — заготовки и повторное использование — L717–724](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L717-L724)
    - [AUD-03.6 — дополнительные атрибуты — L725–732](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L725-L732)
    - [AUD-03.7 — зависимости, архивирование и удаление — L733–742](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L733-L742)
    - [Контроль AUD-03 — L743–756](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L743-L756)
    - [AUD-09.1 — учётные записи и источники аутентификации — L757–764](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L757-L764)
    - [AUD-09.2 — пользователи, группы и роли — L765–840](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L765-L840)
    - [AUD-09.3 — области полномочий и наследование — L841–850](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L841-L850)
    - [AUD-09.4 — делегирование и управление доступом — L851–862](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L851-L862)
    - [AUD-09.5 — видимость зависимостей и пограничных связей — L863–882](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L863-L882)
    - [AUD-09.6/07 — отказ от долгоживущих пользовательских блокировок — L883–890](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L883-L890)
    - [AUD-09.8 — сессии, конкурентные изменения и обновление представлений — L891–898](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L891-L898)
    - [Контроль AUD-09 — L899–913](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L899-L913)
    - [Итоговая сверка AUD-09 — 2026-11-28 — L914–929](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L914-L929)
    - [AUD-04.1 — физическая иерархия и типы Location — L930–937](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L930-L937)
    - [AUD-04.2 — форм-факторы и монтажные семейства — L938–945](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L938-L945)
    - [AUD-04.3 — канонический физический порядок монтажных позиций — L946–951](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L946-L951)
    - [AUD-04.4 — многопозиционная занятость — L952–959](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L952-L959)
    - [AUD-04.5 — дробные монтажные места и ограниченное пространство Location — L960–967](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L960-L967)
    - [AUD-04.6 — создание Location, серии и заготовки структуры — L968–975](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L968-L975)
    - [AUD-04.7 — размещение и перемещение оборудования — L976–983](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L976-L983)
    - [AUD-04.8 — изменение и удаление Location — L984–991](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L984-L991)
    - [Итоговая сверка AUD-04 — 2026-11-28 — L992–997](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L992-L997)
    - [AUD-05.1 — допустимые границы внутренней разводки — L998–1005](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L998-L1005)
    - [AUD-05.2 — характеристики внутренних связей — L1006–1013](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1006-L1013)
    - [AUD-05.3 — заготовки внутренней разводки — L1014–1021](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1014-L1021)
    - [AUD-05.4 — замена и удаление существующих внутренних пар — L1022–1029](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1022-L1029)
    - [AUD-05.5 — общий редактор A/B и режимы сопоставления — L1030–1039](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1030-L1039)
    - [AUD-05.6 — внутренняя разводка и жизненный цикл компонентов — L1040–1045](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1040-L1045)
    - [Итоговая сверка AUD-05 — 2026-11-28 — L1046–1051](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1046-L1051)
    - [AUD-06.1 — извлечение и замена трансиверов — L1052–1059](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1052-L1059)
    - [AUD-06.2 — извлечение и замена плат — L1060–1067](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1060-L1067)
    - [AUD-06.3 — актуальная конструкция шаблона и обязательное обновление экземпляров — L1068–1077](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1068-L1077)
    - [AUD-06.4 — исправление ошибочно выбранного шаблона экземпляра — L1078–1085](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1078-L1085)
    - [AUD-06.5 — замена оборудования как изменение инженерной модели — L1086–1095](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1086-L1095)
    - [AUD-06.6 — массовая перекоммутация и отключение — L1096–1103](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1096-L1103)
    - [AUD-06.7 — защита логических зависимостей L2/L3 — L1104–1111](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1104-L1111)
    - [Итоговая сверка AUD-06 — 2026-11-28 — L1112–1119](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1112-L1119)
    - [AUD-07.1 — включение Location и поддеревьев в компоновку — L1120–1131](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1120-L1131)
    - [AUD-07.2 — автоматическая геометрия и стабильность карты — L1132–1139](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1132-L1139)
    - [AUD-07.3 — обычное представление кабельных маршрутов и пограничных порталов — L1140–1149](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1140-L1149)
    - [AUD-07.4 — семантическая детализация, сворачивание и временное раскрытие — L1150–1159](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1150-L1159)
    - [AUD-07.5 — индикация состояний и инженерные подписи — L1160–1167](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1160-L1167)
    - [AUD-07.6 — навигация, выделение и управление картой — L1168–1177](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1168-L1177)
    - [AUD-07.7 — примечания, отказ от прежних режимов и итоговая сверка — L1178–1185](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1178-L1185)
    - [Итоговая сверка AUD-07 — 2026-11-28 — L1186–1193](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1186-L1193)
    - [AUD-08.1 — инженерные статусы и достоверность сведений — L1194–1201](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1194-L1201)
    - [AUD-08.2 — неполное описание инфраструктуры — L1202–1209](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1202-L1209)
    - [AUD-08.3 — внешние границы и провайдеры — L1210–1217](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1210-L1217)
    - [AUD-08.4 — диагностика оптических противоречий — L1218–1227](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1218-L1227)
    - [AUD-08.5 — исправление и повторная проверка — L1228–1237](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1228-L1237)
    - [AUD-08.6 — будущие наблюдаемые данные и итоговая сверка — L1238–1245](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1238-L1245)
    - [Итоговая сверка AUD-08 — 2026-11-29 — L1246–1253](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1246-L1253)
    - [AUD-10.1 — область действия и срок жизни инженерного Undo/Redo — L1254–1263](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1254-L1263)
    - [AUD-10.2 — области истории и каталог обратимых операций — L1264–1273](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1264-L1273)
    - [AUD-10.3 — выборочное восстановление и конфликты — L1274–1281](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1274-L1281)
    - [AUD-10.4 — корзина и пространственное представление удалённых сущностей — L1282–1291](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1282-L1291)
    - [AUD-10.5 — публикация и компенсирующие операции — L1292–1301](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1292-L1301)
    - [AUD-10.6 — долговременный аудит — L1302–1316](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1302-L1316)
    - [AUD-10.7 — централизованные настройки — L1317–1328](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1317-L1328)
    - [Итоговая сверка AUD-10 — 2026-11-29 — L1329–1339](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1329-L1339)
    - [AUD-11.1 — импорт и экспорт библиотечных определений — L1340–1351](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1340-L1351)
    - [AUD-11.2 — зависимости, идентификаторы и конфликты импорта — L1352–1363](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1352-L1363)
    - [AUD-11.3 — переносимый снимок Workspace и фрагменты инфраструктуры — L1364–1375](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1364-L1375)
    - [AUD-11.4 — импорт Workspace и инфраструктурных фрагментов, приватные/общие Workspace — L1376–1387](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1376-L1387)
    - [AUD-11.5 — резервное копирование экземпляра NetMap — L1388–1397](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1388-L1397)
    - [AUD-11.6 — восстановление из резервной копии — L1398–1407](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1398-L1407)
    - [AUD-11.7 — административный сброс данных — L1408–1424](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1408-L1424)
    - [AUD-11.8 — полномочия, атомарность, конкуренция и отказы — L1425–1438](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1425-L1438)
    - [AUD-11.9 — критерии приёмки и итоговая сверка — L1439–1466](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1439-L1466)
    - [Итоговая сверка AUD-11 — 2026-11-29 — L1467–1470](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1467-L1470)
    - [Контрольная сверка AUD-01–11 перед AUD-12 — решение пользователя от 2026-11-29 — L1471–1474](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1471-L1474)
  - [Точка продолжения — L1475–1510](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1475-L1510)

## Сплошное чтение

Диапазоны без пропусков, рассчитаны по строкам для ограничения размера отдельных выдач. Последняя строка может быть пустой. Статус всех диапазонов на момент создания индекса — не подтверждён как полностью прочитанный; ведение фактического покрытия отдельно. При ограничении инструмента дробить диапазон и проверять точные границы.

| ID | Строки | Символов (с LF, оценка) |
|---|---|---:|
| R01 | [1–87](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1-L87) | 10123 |
| R02 | [88–143](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L88-L143) | 9888 |
| R03 | [144–195](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L144-L195) | 10422 |
| R04 | [196–249](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L196-L249) | 10175 |
| R05 | [250–291](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L250-L291) | 10268 |
| R06 | [292–343](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L292-L343) | 9936 |
| R07 | [344–391](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L344-L391) | 9833 |
| R08 | [392–433](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L392-L433) | 10290 |
| R09 | [434–496](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L434-L496) | 10409 |
| R10 | [497–550](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L497-L550) | 10283 |
| R11 | [551–602](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L551-L602) | 10216 |
| R12 | [603–674](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L603-L674) | 10417 |
| R13 | [675–714](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L675-L714) | 10005 |
| R14 | [715–762](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L715-L762) | 9671 |
| R15 | [763–786](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L763-L786) | 10140 |
| R16 | [787–810](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L787-L810) | 10420 |
| R17 | [811–854](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L811-L854) | 9582 |
| R18 | [855–880](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L855-L880) | 8998 |
| R19 | [881–922](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L881-L922) | 10270 |
| R20 | [923–963](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L923-L963) | 9938 |
| R21 | [964–1001](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L964-L1001) | 10368 |
| R22 | [1002–1037](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1002-L1037) | 10317 |
| R23 | [1038–1071](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1038-L1071) | 9849 |
| R24 | [1072–1099](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1072-L1099) | 9927 |
| R25 | [1100–1133](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1100-L1133) | 9817 |
| R26 | [1134–1171](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1134-L1171) | 9649 |
| R27 | [1172–1213](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1172-L1213) | 10312 |
| R28 | [1214–1257](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1214-L1257) | 9798 |
| R29 | [1258–1295](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1258-L1295) | 10294 |
| R30 | [1296–1341](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1296-L1341) | 10066 |
| R31 | [1342–1369](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1342-L1369) | 10366 |
| R32 | [1370–1411](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1370-L1411) | 10278 |
| R33 | [1412–1472](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1412-L1472) | 9758 |
| R34 | [1473–1476](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1473-L1476) | 1456 |
| R35 | [1477–1480](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1477-L1480) | 10319 |
| R36 | [1481–1510](https://github.com/scvarr/netmap/blob/4a2b83ea419571065d5a2faeefa27281cc5dd2a9/docs/UX_V2_WORKBENCH_DESIGN.md#L1481-L1510) | 5513 |

## Контрольные стыки (план, не выводы)

| Стык | AUD |
|---|---|
| Границы G2 и гарантии G1 | 01, 05, 06, 07, 08, 11 |
| Workspace, компоновки, рабочие снимки, ACL | 02, 07, 09, 10, 11 |
| Библиотечная identity, ревизии, зависимости и импорт | 03, 05, 06, 09, 10, 11 |
| Физическая занятость, монтаж, удаление и перемещение | 04, 05, 06, 07, 09, 10 |
| Коммутация, трассировка, статусы и логические зависимости | 05, 06, 07, 08, 09 |
| Конкуренция, публикация, Undo/Redo, аудит | 02, 03, 04, 05, 06, 09, 10, 11 |
| Экспорт, импорт, backup, restore, reset и полномочия | 01, 02, 03, 09, 10, 11 |

## Точка продолжения

Первичный сквозной проход зафиксирован в [COVERAGE.md](COVERAGE.md), [FINDINGS.md](FINDINGS.md) и [SOURCES.md](SOURCES.md) коммитом `803496918a56eba42ea8e261cbe7ca818a303df6`. Все обязательные исходники прочитаны. Следующее действие — согласование CA-01/04, затем связанных вопросов ACL, публикации и остальных замечаний по порядку реестра. Повторный проход и явное закрытие контрольного аудита ещё не выполнены. AUD-12 и реализация не начаты.

## Актуальная точка продолжения — 2026-11-30

Раздел выше сохранён как история первичного прохода. Актуальный реестр и порядок согласования — [повторный контрольный проход](FINDINGS.md#повторный-контрольный-проход--2026-11-30), коммит `7996f697a82012f711d0eea5acf293480ca111c3`. Все CA-01–30 повторно оценены, добавлены CA-31–43. 10 RESOLVED, 4 NOT APPLICABLE, 29 OPEN (5 P0, 16 P1, 8 P2). Ограничение повторного чтения исходников явно зафиксировано в FINDINGS и COVERAGE; контрольный аудит OPEN. Не переходить к AUD-12 и реализации; не считать предложенные решения согласованными.

### Продолжение согласования — CA-31

CA-31 RESOLVED, независимые области полномочий и отказ от явного DENY — в [DECISIONS.md](DECISIONS.md#ca-31--независимые-области-полномочий-отказ-от-явного-deny). Актуальные статусы: 11 RESOLVED, 4 NOT APPLICABLE, 28 OPEN (4 P0, 16 P1, 8 P2), всего 43. Следующий предмет — CA-32. Контрольный аудит OPEN, ограничение полноты повторного чтения сохраняется.

### Продолжение согласования — CA-32

CA-32 RESOLVED: [общие и локальные конструктивные шаблоны Workspace](DECISIONS.md#ca-32--общие-и-локальные-конструктивные-шаблоны-принадлежность-workspace). Актуальные статусы: 12 RESOLVED, 4 NOT APPLICABLE, 27 OPEN (3 P0, 16 P1, 8 P2), всего 43. Следующий предмет — CA-19. Контрольный аудит OPEN, ограничение полноты повторного чтения сохраняется.

### Продолжение согласования — CA-19

CA-19 RESOLVED: [контролируемый допуск после полного восстановления](DECISIONS.md#ca-19--контролируемый-допуск-в-эксплуатацию-после-полного-восстановления). Актуальные статусы: 13 RESOLVED, 4 NOT APPLICABLE, 26 OPEN (2 P0, 16 P1, 8 P2), всего 43. Следующий предмет — CA-22. Контрольный аудит OPEN, ограничение полноты повторного чтения сохраняется.

### Продолжение согласования — CA-22

CA-22 RESOLVED: [недоступность LDAP/AD, ограниченное доверие и отзыв доступа](DECISIONS.md#ca-22--недоступность-ldapad-ограниченное-доверие-и-отзыв-доступа). Актуальные статусы: 14 RESOLVED, 4 NOT APPLICABLE, 25 OPEN (2 P0, 15 P1, 8 P2), всего 43. Следующий предмет — CA-21. Контрольный аудит OPEN, ограничение полноты повторного чтения сохраняется.

### Продолжение согласования — CA-21

CA-21 RESOLVED: [единый контракт повторов и однократного применения операции](DECISIONS.md#ca-21--единый-контракт-повторов-и-однократного-применения-операции). Актуальные статусы: 15 RESOLVED, 4 NOT APPLICABLE, 24 OPEN (1 P0, 15 P1, 8 P2), всего 43. Следующий предмет — CA-34. Контрольный аудит OPEN, ограничение полноты повторного чтения сохраняется.

### Продолжение согласования — CA-34

CA-34 RESOLVED: [конкурентная запись и архивное состояние Workspace](DECISIONS.md#ca-34--конкурентная-запись-и-архивное-состояние-workspace). Актуальные статусы: 16 RESOLVED, 4 NOT APPLICABLE, 23 OPEN (1 P0, 14 P1, 8 P2), всего 43. Следующий предмет — CA-36. Контрольный аудит OPEN, ограничение полноты повторного чтения сохраняется.

### Продолжение согласования — CA-36

CA-36 RESOLVED: [единая обратимая история Workspace вместо персональных стеков](DECISIONS.md#ca-36--единая-обратимая-история-workspace-вместо-персональных-стеков). Актуальные статусы: 17 RESOLVED, 4 NOT APPLICABLE, 22 OPEN (1 P0, 13 P1, 8 P2), всего 43. Следующий предмет — CA-37. Контрольный аудит OPEN, ограничение полноты повторного чтения сохраняется.

### Продолжение согласования — CA-37

CA-37 RESOLVED: [lifecycle применённых шагов и независимость инженерной обратимости от плана](DECISIONS.md#ca-37--lifecycle-применённых-шагов-и-независимость-инженерной-обратимости-от-плана). Актуальные статусы: 18 RESOLVED, 4 NOT APPLICABLE, 21 OPEN (1 P0, 12 P1, 8 P2), всего 43. Следующий предмет — CA-38. Контрольный аудит OPEN, ограничение полноты повторного чтения сохраняется.

### Продолжение согласования — CA-38

CA-38 RESOLVED: [планы принадлежат Workspace, зависимости и полномочия](DECISIONS.md#ca-38--планы-принадлежат-workspace-зависимости-и-полномочия). Актуальные статусы: 19 RESOLVED, 4 NOT APPLICABLE, 20 OPEN (1 P0, 11 P1, 8 P2), всего 43. Следующий предмет — CA-39. Контрольный аудит OPEN, ограничение полноты повторного чтения сохраняется.

### Продолжение согласования — CA-39

CA-39 RESOLVED: [компоновки Workspace и границы составной обратимости](DECISIONS.md#ca-39--компоновки-workspace-и-границы-составной-обратимости). Актуальные статусы: 20 RESOLVED, 4 NOT APPLICABLE, 19 OPEN (1 P0, 10 P1, 8 P2), всего 43. Следующий предмет — CA-42. Контрольный аудит OPEN, ограничение полноты повторного чтения сохраняется.

### Продолжение согласования — CA-42

CA-42 RESOLVED: [аудит внешних эффектов и независимые сроки хранения](DECISIONS.md#ca-42--аудит-внешних-эффектов-и-независимые-сроки-хранения). Актуальные статусы: 21 RESOLVED, 4 NOT APPLICABLE, 18 OPEN (1 P0, 9 P1, 8 P2), всего 43. Следующий предмет — CA-33 (последний P0). Контрольный аудит OPEN, ограничение полноты повторного чтения сохраняется.

### Продолжение согласования — CA-33

CA-33 RESOLVED: [составная трассировка и доказательность сокращённого экспортного транзита](DECISIONS.md#ca-33--составная-трассировка-и-доказательность-сокращённого-экспортного-транзита). Актуальные статусы: 22 RESOLVED, 4 NOT APPLICABLE, 17 OPEN (0 P0, 9 P1, 8 P2), всего 43. Следующий предмет — CA-35. Все текущие P0 согласованы продуктово, но контрольный аудит OPEN, ограничение полноты повторного чтения сохраняется.

### Продолжение согласования — CA-35

CA-35 RESOLVED: [архивные определения и исторические конструктивные ревизии](DECISIONS.md#ca-35--архивные-определения-и-исторические-конструктивные-ревизии). Актуальные статусы: 23 RESOLVED, 4 NOT APPLICABLE, 16 OPEN (0 P0, 8 P1, 8 P2), всего 43. Следующий предмет — CA-40. Контрольный аудит OPEN, ограничение полноты повторного чтения сохраняется.

### Продолжение согласования — CA-40

CA-40 RESOLVED: [явное удаление при управляемом слиянии импортированного фрагмента](DECISIONS.md#ca-40--явное-удаление-при-управляемом-слиянии-импортированного-фрагмента). Актуальные статусы: 24 RESOLVED, 4 NOT APPLICABLE, 15 OPEN (0 P0, 7 P1, 8 P2), всего 43. Следующий предмет — CA-41. Контрольный аудит OPEN, ограничение полноты повторного чтения сохраняется.

### Продолжение согласования — CA-41

CA-41 RESOLVED: [согласованный экспорт, копирование и выдача серверных артефактов](DECISIONS.md#ca-41--согласованный-экспорт-копирование-и-выдача-серверных-артефактов). Актуальные статусы: 25 RESOLVED, 4 NOT APPLICABLE, 14 OPEN (0 P0, 6 P1, 8 P2), всего 43. Следующий предмет — CA-15. Контрольный аудит OPEN, ограничение полноты повторного чтения сохраняется.

### Продолжение согласования — CA-15

CA-15 RESOLVED: [маркировка и история Cable в пределах Workspace](DECISIONS.md#ca-15--маркировка-и-история-cable-в-пределах-workspace). Актуальные статусы: 26 RESOLVED, 4 NOT APPLICABLE, 13 OPEN (0 P0, 5 P1, 8 P2), всего 43. Следующий предмет — CA-14. Контрольный аудит OPEN, ограничение полноты повторного чтения сохраняется.

### Продолжение согласования — CA-14

CA-14 RESOLVED: [ожидаемая полнота многоканального окончания](DECISIONS.md#ca-14--ожидаемая-полнота-многоканального-окончания). FN-030 остаётся OPEN до реализации и приёмки. Актуальные статусы: 27 RESOLVED, 4 NOT APPLICABLE, 12 OPEN (0 P0, 4 P1, 8 P2), всего 43. Следующий предмет — CA-43. Контрольный аудит OPEN, ограничение полноты повторного чтения сохраняется.

### Продолжение согласования — CA-43

CA-43 RESOLVED: [identity аппаратных компонентов и интерфейсов при замене](DECISIONS.md#ca-43--identity-аппаратных-компонентов-и-интерфейсов-при-замене). Актуальные статусы: 28 RESOLVED, 4 NOT APPLICABLE, 11 OPEN (0 P0, 3 P1, 8 P2), всего 43. Следующий предмет — CA-10. Контрольный аудит OPEN, ограничение полноты повторного чтения сохраняется.

### Продолжение согласования — CA-10

CA-10 RESOLVED: [вместимость ограниченного физического пространства Location](DECISIONS.md#ca-10--вместимость-ограниченного-физического-пространства-location). Актуальные статусы: 29 RESOLVED, 4 NOT APPLICABLE, 10 OPEN (0 P0, 2 P1, 8 P2), всего 43. Следующий предмет — CA-09. Контрольный аудит OPEN, ограничение полноты повторного чтения сохраняется.

### Продолжение согласования — CA-09

CA-09 RESOLVED: [статическое и динамическое членство именованных компоновок](DECISIONS.md#ca-09--статическое-и-динамическое-членство-именованных-компоновок). Актуальные статусы: 30 RESOLVED, 4 NOT APPLICABLE, 9 OPEN (0 P0, 1 P1, 8 P2), всего 43. Следующий предмет — CA-16. Контрольный аудит OPEN, ограничение полноты повторного чтения сохраняется.

### Продолжение согласования — CA-16

CA-16 RESOLVED: [дополнительные атрибуты, производитель и модель](DECISIONS.md#ca-16--дополнительные-атрибуты-производитель-и-модель). Актуальные статусы: 31 RESOLVED, 4 NOT APPLICABLE, 8 OPEN (0 P0, 0 P1, 8 P2), всего 43. Следующий предмет — CA-23. Все текущие P0/P1 согласованы продуктово; контрольный аудит OPEN, ограничение полноты повторного чтения сохраняется.

### Продолжение согласования — CA-23

CA-23 RESOLVED: [исключение внешнего DIRECT_CONNECTION и точный доступ к физическим каналам](DECISIONS.md#ca-23--исключение-внешнего-direct_connection-и-точный-доступ-к-физическим-каналам). Осознанное изменение G1 в целевом G2, требуется отдельная техническая сверка/приёмка. Актуальные статусы: 32 RESOLVED, 4 NOT APPLICABLE, 7 OPEN (0 P0, 0 P1, 7 P2), всего 43. Следующий предмет — CA-24. Контрольный аудит OPEN, ограничение полноты повторного чтения сохраняется.

### Продолжение согласования — CA-24 и граница новой сессии

CA-24 RESOLVED: [сохранение серверного ядра L2/L3 без расширения продуктового G2](DECISIONS.md#ca-24--сохранение-серверного-ядра-l2l3-без-расширения-продуктового-g2). Актуальные статусы: 33 RESOLVED, 4 NOT APPLICABLE, 6 OPEN (0 P0, 0 P1, 6 P2), всего 43. Открыты CA-25–30; следующий предмет — CA-25. Пользователь согласовал переход в новый чат. Контрольный аудит OPEN, ограничение полноты повторного чтения сохраняется; AUD-12 и реализация не начаты.

### Продолжение согласования — CA-25

CA-25 RESOLVED: [исторические формулировки и нормативные источники истины](DECISIONS.md#ca-25--исторические-формулировки-и-нормативные-источники-истины). Матрица замещения обязательна при AUD-12. 43 записи: 34 RESOLVED, 4 NOT APPLICABLE, 5 OPEN (CA-26–30, все P2), PARTIAL нет. Следующий предмет — CA-26. Контрольный аудит OPEN; остаток повторной проверки покрытия сохраняется. AUD-12 и реализация не начаты.

### Продолжение согласования — CA-26

CA-26 RESOLVED: [остаточные FIELD_NOTES и границы их переноса в G2](DECISIONS.md#ca-26--остаточные-field_notes-и-границы-их-переноса-в-g2). 49 активных FN остаются в журнале без изменения статусов. 43 записи: 35 RESOLVED, 4 NOT APPLICABLE, 4 OPEN (CA-27–30, все P2), PARTIAL нет. Следующий предмет — CA-27. Контрольный аудит OPEN; остаток повторной проверки покрытия сохраняется. AUD-12 и реализация не начаты.

### Продолжение согласования — CA-27

CA-27 RESOLVED: [производительность, масштабирование и гарантии evidence](DECISIONS.md#ca-27--производительность-масштабирование-и-гарантии-evidence). Числовые бюджеты и выбор технологий по измерениям перед milestones; обязательна итоговая нагрузочная приёмка G2. 43 записи: 36 RESOLVED, 4 NOT APPLICABLE, 3 OPEN (CA-28–30, все P2), PARTIAL нет. Следующий предмет — CA-28. Контрольный аудит OPEN; остаток повторной проверки покрытия сохраняется. AUD-12 и реализация не начаты.

### Продолжение согласования — CA-28 и TECH-01

CA-28 RESOLVED: [безопасность пакетов и резервных копий](DECISIONS.md#ca-28--безопасность-пакетов-и-резервных-копий). 43 записи: 37 RESOLVED, 4 NOT APPLICABLE, 2 OPEN (CA-29/30, оба P2), PARTIAL нет. Следующий предмет — CA-29. Контрольный аудит OPEN; остаток повторной проверки покрытия сохраняется. AUD-12 и реализация не начаты.

**Согласованный линейный порядок:** закрытие контрольного аудита → AUD-12 → документационный перенос и приёмка в main → предварительная декомпозиция → [TECH-01](DECISIONS.md#tech-01--последовательный-выбор-технологического-стека-перед-реализацией-g2) → уточнение milestones и последовательная реализация G2. Не вести серверные milestones параллельно с Performance Lab. Основной критерий исследования — отзывчивость приложения. Лабораторная ветка не создана, стек не выбран.

### Продолжение согласования — CA-29

CA-29 RESOLVED: [границы предметной модели относительно DCIM/IPAM](DECISIONS.md#ca-29--границы-предметной-модели-относительно-dcimipam). Новые продуктовые требования не добавлены. 43 записи: 38 RESOLVED, 4 NOT APPLICABLE, 1 OPEN (CA-30, P2), PARTIAL нет. Следующий предмет — CA-30. Контрольный аудит OPEN; остаток повторной проверки покрытия сохраняется. AUD-12 и реализация не начаты. Линейный порядок и TECH-01 сохраняются.

### Продолжение согласования — CA-30

CA-30 RESOLVED: [итоговая сверка архитектурных упрощений](DECISIONS.md#ca-30--итоговая-сверка-архитектурных-упрощений). 43 записи: 39 RESOLVED, 4 NOT APPLICABLE, 0 OPEN, 0 PARTIAL. Все вопросы текущего реестра согласованы. Контрольный аудит остаётся OPEN до завершения остаточной сверки покрытия и явного закрытия. AUD-12 и реализация не начаты. Следующее действие — завершить остаточную контрольную сверку, представить итоговый отчёт и получить явное согласование закрытия аудита; затем AUD-12 в новой сессии. TECH-01 остаётся согласованной последовательной точкой выбора стека до реализации G2.

### Итоговый отчёт контрольного аудита — 2026-12-01

[Итоговая контрольная сверка и заключение](COVERAGE.md#итоговая-контрольная-сверка--2026-12-01) готовы к принятию. Реестр: 43/43 согласовано (39 RESOLVED, 4 NOT APPLICABLE, 0 OPEN, 0 PARTIAL), новых продуктовых CA в завершающей проверке не выявлено. Отдельно зафиксированы объём проверки, пределы повторного дословного чтения, сохраняемые требования и технические обязательства. Аудит остаётся OPEN до явного принятия отчёта пользователем; AUD-12 и реализация не начаты. При принятии зафиксировать закрытие, подготовить recovery prompt и перейти в новый чат. Последовательность TECH-01 и запрет параллельной разработки сохраняются.
