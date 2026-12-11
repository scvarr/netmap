# Начальное наполнение библиотеки трансиверов R02-03D

Миграция `g2_0021` поставляет 20 шаблонов общей библиотеки и четыре записи
Manufacturer. Дата сверки всех строк с первичными источниками — 11.12.2026.
[Согласованный контракт R02-03D][contract].

## Изделия и спецификации

Артикул в таблице соответствует полю `model`. Для Huawei в скобках указано
название изделия производителя. Скорость — номинальная скорость Ethernet,
дальность — паспортное значение при указанных условиях. TX/RX — номиналы.
Знак «—» в полях характеристик соответствует `null`. При единственном
номинале производителя без отдельного RX поле RX оставлено пустым.

| № UUID | Производитель | Модель | Исполнение | Место / окончание | Волокно | Мбит/с | м | TX / RX, нм | Условия и первичная спецификация |
|---|---|---|---|---|---|---:|---:|---|---|
| 001 | D-Link | DGS-712 | SFP 1000BASE-T | SFP / RJ45 | — | 1000 | 100 | — / — | Cat 5/5e/6. [D-Link DEM-300, технические характеристики][dl300] |
| 002 | D-Link | DEM-311GT | SFP 1000BASE-SX | SFP / LC Duplex | MM | 1000 | 550 | 850 / — | 50/125 мкм, 220 м на 62,5/125 мкм. [D-Link, таблица аксессуаров][dleu] |
| 003 | D-Link | DEM-310GT | SFP 1000BASE-LX | SFP / LC Duplex | SM | 1000 | 10000 | 1310 / — | 9/125 мкм. Поле скорости отражает 1000BASE-LX. [D-Link DEM-300][dl300] |
| 004 | D-Link | DEM-410T | SFP+ 10GBASE-T | SFP / RJ45 | — | 10000 | 30 | — / — | Cat 6A при 10 Гбит/с. [D-Link DEM-400][dl400], [D-Link, таблица скоростей и дальностей][dlall] |
| 005 | D-Link | DEM-431XT | SFP+ 10GBASE-SR | SFP / LC Duplex | MM | 10000 | 300 | 850 / — | OM3, меньшая дальность на OM1/OM2. [D-Link DEM-400][dl400] |
| 006 | D-Link | DEM-432XT | SFP+ 10GBASE-LR | SFP / LC Duplex | SM | 10000 | 10000 | 1310 / — | 9/125 мкм. [D-Link DEM-400][dl400] |
| 007 | D-Link | DEM-S2801SR | SFP28 25GBASE-SR | SFP / LC Duplex | MM | 25000 | 100 | 850 / — | OM4, 70 м на OM3. [D-Link, таблица аксессуаров][dleu], [DXS-1210, Hardware Installation Guide][dl1210] |
| 008 | Huawei | 02313URD (eSFP-GE-SX-MM850) | eSFP 1000BASE-SX | SFP / LC Duplex | MM | 1000 | 550 | 850 / — | OM2, номинал каталога. Другие классы волокна описаны в Hardware Description. [Huawei Info-Finder][hwge], [Huawei S6700, табл. 10-24][hwge-hw] |
| 009 | Huawei | 02313URF (SFP-GE-LX-SM1310) | eSFP 1000BASE-LX10 | SFP / LC Duplex | SM | 1000 | 10000 | 1310 / — | [Huawei Info-Finder][hwge], [Huawei S6700, § 10.4.25][hwgelx-hw] |
| 010 | Huawei | 02311SKW (SFP-10G-SR) | SFP+ 10GBASE-SR | SFP / LC Duplex | MM | 10000 | 300 | 850 / — | OM3. [Huawei Info-Finder][hw10], [Huawei S210, табл. 7-49][hwsr-hw] |
| 011 | Huawei | 02310QDJ (SFP-10G-LR) | SFP+ 10GBASE-LR | SFP / LC Duplex | SM | 10000 | 10000 | 1310 / — | Запись относится к указанному артикулу; у торгового обозначения есть варианты. [Huawei Info-Finder][hw10] |
| 012 | Lenovo | 00FE333 | SFP 1000BASE-T | SFP / RJ45 | — | 1000 | 100 | — / — | Cat 5/5e/6. [Lenovo SI4093, таблицы трансиверов и кабелей][lensi] |
| 013 | Lenovo | 81Y1622 | SFP 1000BASE-SX | SFP / LC Duplex | MM | 1000 | 550 | 850 / — | 50/125 мкм, 220 м на 62,5/125 мкм. [Lenovo SI4093][lensi] |
| 014 | Lenovo | 90Y9424 | SFP 1000BASE-LX | SFP / LC Duplex | SM | 1000 | 10000 | 1310 / — | [Lenovo SI4093][lensi] |
| 015 | Lenovo | 7G17A03130 | SFP+ 10GBASE-T | SFP / RJ45 | — | 10000 | 30 | — / — | Cat 6A/7. [Lenovo NE0152TO, табл. 3–4][lenne] |
| 016 | Lenovo | 46C3447 | SFP+ 10GBASE-SR | SFP / LC Duplex | MM | 10000 | 400 | 850 / — | OM4, 300 м на OM3. [Lenovo SI4093][lensi] |
| 017 | Lenovo | 90Y9412 | SFP+ 10GBASE-LR | SFP / LC Duplex | SM | 10000 | 10000 | 1310 / — | [Lenovo SI4093][lensi] |
| 018 | Cisco | SFP-10G-ER | SFP+ 10GBASE-ER | SFP / LC Duplex | SM | 10000 | 40000 | 1550 / 1550 | G.652. Таблица Cisco указывает общий номинал и рабочий диапазон 1530–1565 нм. [Cisco 10GBASE SFP+, таблица оптики][cs10], [Cisco NCS 6000, параметры TX/RX][cs10hw] |
| 019 | Cisco | QSFP-40G-SR4-S | QSFP+ 40GBASE-SR4 | QSFP / MPO 8 (4+4) | MM | 40000 | 150 | 850 / 850 | OM4/OM5, 100 м на OM3. Четыре TX и четыре RX в корпусе MPO-12, диапазон 840–860 нм по каждому каналу. [Cisco 40GBASE QSFP, табл. 1, 2 и 6][cs40] |
| 020 | Cisco | QSFP-100G-LR-S | QSFP28 100GBASE-LR1 | QSFP / LC Duplex | SM | 100000 | 10000 | 1310 / 1310 | G.652, диапазон 1304,5–1317,5 нм. Артикул LR-S относится к одноволновому LR1. [Cisco 100GBASE QSFP, табл. 1, 2 и 4][cs100] |

## Справочные определения и UUID

| Определение | UUID | Конструктивный факт |
|---|---|---|
| RJ45 | `f99f45aa-6ebe-47cd-9721-0179348ecc35` | COPPER, один Ethernet-канал `1` |
| LC Duplex | `936ba05b-57e6-46a0-9463-59aa6fda5c46` | FIBER, два канала `A, B` |
| MPO 8 (4+4) | `4ba68185-79a1-4144-a15f-a6658afd4380` | FIBER, восемь занятых позиций `1, 2, 3, 4, 9, 10, 11, 12` из двенадцати |
| SFP | `20f48e32-028e-4460-8e2f-0f40067ee249` | Механика базового SFP, включая eSFP, SFP+ и SFP28 |
| QSFP | `c7af4de5-c4f2-44de-95e6-8373d2544c4c` | Механика семейства QSFP, включая QSFP+ и QSFP28 |

Идентификаторы производителя — D-Link `f7316a8b-5587-4581-8c37-41ef3d401b08`,
Huawei `095df379-ee06-4caf-9ea1-a7ca8aa21653`, Lenovo
`37516cd2-931d-41ed-9716-3e90d954507c`, Cisco
`ec18b65c-3a65-4622-8699-0739e3b276d1`.

Для каждой строки подставьте постоянный трёхзначный суффикс из столбца
«№ UUID» вместо `NNN`. Он закреплён за изделием независимо от порядка строк.

| Запись | UUID |
|---|---|
| Шаблон | `2943b0ac-0c55-48a4-a210-168df93afNNN` |
| Публикация №1 | `c13821d3-83ae-404f-9122-a5861236aNNN` |
| Локальное окончание | `6f3a5e54-d345-4c36-ab62-915ed30d5NNN` |

## Правила обновления и ограничения

- Однократная миграция создаёт кандидата, фиксирует проверку, вставляет
  публикацию под действующим PostgreSQL guard и удаляет кандидата в той же
  транзакции. Пользовательские операции и аудит при этом не создаются.
- Отсутствие или архив нужного физического UUID, смена среды, состава или
  порядка каналов приводят к пропуску только зависимых изделий. Текущее
  значение `structure_id` берётся при совпадении физической семантики.
  ModulePortType хранит механическую семантику в идентичности определения.
  Имя, описание и цвет обоих справочников можно менять без влияния на привязку.
- Если UUID производителя уже занят, вся его группа пропускается даже при
  совпадении названия и активности. Любой занятый или ранее зарезервированный
  UUID шаблона либо занятый UUID публикации также приводит к пропуску изделия.
  Одноимённые записи с другими UUID сосуществуют без объединения.
- Справочные UUID и удалённые шаблоны не восстанавливаются. Шаблоны управляются
  обычными командами библиотеки. Bootstrap не выполняет наполнение.
- Дальность в модели скалярная. Варианты зависят от категории кабеля,
  класса волокна и оптического бюджета. Соответствие типу места описывает
  механическую допустимость. Проверка кодирования, теплового режима, оптики
  и поддержки конкретным оборудованием остаётся на стороне инженера.

## Рассмотренные и исключённые изделия

| Изделие | Причина |
|---|---|
| Huawei SFP-GE-LX-SM1310-BIDI (02315285), Cisco QSFP-40G-SR-BD | Для одно- или двухволоконной BiDi-схемы нужны сведения о направлении и сочетании длин волн на каждом волокне. [Huawei Info-Finder][hwge], [Cisco 40GBASE QSFP][cs40] |
| Cisco QSFP-4SFP10G-CU1M, QSFP-4X10G-AC1M | Сборки DAC и AOC с несколькими концами, выходящими за конструкцию одного сменного модуля с одним физическим окончанием. [Cisco 40GBASE QSFP][cs40] |
| Cisco QSFP-100G-LR4-S | Четыре разных оптических номинала LR4 на одном направлении. В набор выбран одноволновый LR1. [Cisco 100GBASE QSFP][cs100] |
| Lenovo 00MY034, D-Link DEM-410T в режиме 1 Гбит/с | Модель хранит одну скорость и одну дальность. 00MY034 исключён как двухскоростное изделие. Для DEM-410T указан только основной режим 10GBASE-T, отдельно подтверждённый производителем. [Lenovo SI4093][lensi], [D-Link, таблица скоростей и дальностей][dlall] |
| Lenovo 90Y9415 | Lenovo Press указывает 1310 нм в таблице для изделия, маркированного как 10GBASE-ER. Номинал не подтверждён независимой первичной карточкой изделия. Дальняя линия представлена проверенным Cisco SFP-10G-ER. [Lenovo NE0152TO, табл. 4][lenne] |

[contract]: https://github.com/scvarr/netmap/blob/35f1493fd43a41d56a0b5040147f32f37d8b5344/docs/r02/03d-transceiver-seed.md
[dl300]: https://support.dlink.com/resource/PRODUCTS/DEM-310GT/DEM-300%20Series_DATASHEET_1.03_WW.pdf#page=2
[dl400]: https://support.dlink.com/resource/PRODUCTS/DEM-400-Series/DEM-400%20Series_v3.00_WW.pdf#page=2
[dlall]: https://support.dlink.com/resource/products/DEM-311GT/REVA/DEM-SERIES_DATASHEET_1.10_EN_US.pdf#page=6
[dleu]: https://www.dlink.com/rs/sr/-/media/resource-centre/brochures-and-product-guides/2025-q2-d-link-product-guide-eu.pdf#page=17
[dl1210]: https://support.dlink.com/resource/PRODUCTS/DXS-1210-28S/REVA/DXS-1210-28T_S_REVA_HARDWARE_INSTALL_GUIDE_v1.00_WW.pdf#page=28
[hwge]: https://info.support.huawei.com/info-finder/vue/en/enterprise/openSearch?area=recommend&keyword=CE5855-48T4XS%2898012222%29+supported+Optical+Module
[hwge-hw]: https://www.tamkeen-itc.com/shop/sfp-ge-lx-sm1310-optical-transceiver-esfp-ge-single-mode-module-1310nm-10km-lc-3731/document/271#page=38
[hwgelx-hw]: https://www.tamkeen-itc.com/shop/sfp-ge-lx-sm1310-optical-transceiver-esfp-ge-single-mode-module-1310nm-10km-lc-3731/document/271#page=39
[hw10]: https://info.support.huawei.com/info-finder/vue/en/enterprise/openSearch?area=recommend&keyword=S5755-H24UTM4X4Y2C+supported+Optical+Module
[hwsr-hw]: https://download.discomp.cz/Huawei/Manuals/S210%20Series%20Switches%20Hardware%20Description.pdf#page=158
[lensi]: https://lenovopress.lenovo.com/tips1045#network-cabling-requirements
[lenne]: https://lenovopress.lenovo.com/lp1029-lenovo-thinksystem-ne0152to-gigabit-ethernet-switch#network-cabling-requirements
[cs10]: https://www.cisco.com/c/en/us/products/collateral/interfaces-modules/transceiver-modules/data_sheet_c78-455693.html
[cs10hw]: https://www.cisco.com/c/en/us/td/docs/iosxr/ncs6000/hardware-install/hig/b-ncs6000-hardware-installation-guide.pdf#page=146
[cs40]: https://www.cisco.com/c/en/us/products/collateral/interfaces-modules/transceiver-modules/data_sheet_c78-660083.html
[cs100]: https://www.cisco.com/c/en/us/products/collateral/interfaces-modules/transceiver-modules/datasheet-c78-736282.html
