# R02-02D · Начальная применимость

> Исторический документ. Corrective 01 заменяет первоначальный контракт применимости.

Всего 71 исходных разрешений для 27 из 77 типов окончаний и 17 из 29 типов кабелей.
Постоянные UUID, ожидаемые среда и каналы PortType и ожидаемые среда и начальный оптический режим CableType записаны в [g2_0015](../../alembic/versions/g2_0015_cable_applicability.py). Исходные определения и их UUID описаны отдельно. [PortType](port-type-presets.md) · [CableType](location-cable-type-presets.md)

CableType обозначает семейство физической линии. Приведённые заводские изделия служат свидетельством применения семейства с конкретным окончанием. Выбор зависит от фактических разъёмов, состава, числа пар, сопротивления, распиновки, полярности и характеристик установленной линии. Разные категории, например OS2 и G.657, остаются самостоятельными UUID, даже если описание одного волокна использует обе классификации. [Уточнение координатора](https://github.com/scvarr/netmap/blob/41f05252e0bfe7e5c77a490740d5f7ad4514c2be/docs/r02/02d-cable-applicability.md)

## Все исходные PortType

| Окончания | Разрешённые семейства | Основание |
| --- | --- | --- |
| RJ45 | Cat 3; Cat 4; Cat 5; Cat 5e; Cat 6; Cat 6A; Cat 8 | Cisco указывает Cat 3/4/5 для 10BASE-T. Fluke документирует категории TIA и адаптеры RJ45, включая Cat 8. Для Cat 8 имеется в виду исполнение TIA с RJ45. [Cisco](https://www.cisco.com/c/en/us/support/docs/routers/10000-series-routers/46792-ethbase.html) · [Fluke](https://www.flukenetworks.com/datacom-cabling/Versiv/dsx-cableanalyzer-series) |
| BNC 50 Ω; N 50 Ω | 50 Ω | Тонкий 10BASE2 и толстый 10BASE5 используют коаксиал 50 Ω. Сечение и серия разъёма конкретного кабеля проверяются отдельно. [Cisco](https://www.cisco.com/c/en/us/support/docs/routers/10000-series-routers/46792-ethbase.html) · [Amphenol RF](https://www.amphenolrf.com/en-us/resources/faq/can-i-use-50-ohm-connectors-in-a-75-ohm-system/) |
| AUI DA-15; DE-9 Token Ring | Без исходных разрешений | У AUI собственный кабель интерфейса DTE–MAU, а исходный DE-9 описывает экранированную линию IBM Token Ring. В каталоге нет подтверждённого отдельного семейства для этих исполнений. [Cisco, Ethernet and Token Ring](https://www.cisco.com/c/en/us/td/docs/routers/access/interfaces/nm/hardware/installation/guide/ConntEth.pdf) |
| RJ-48C | Cat 3; Cat 5 | Cisco допускает Cat 3 или Cat 5 FTP на RJ-48C для E1. Для конкретной линии остаются требования к экранированию и сопротивлению 120 Ω. [Cisco, E1](https://www.cisco.com/c/en/us/td/docs/interfaces_modules/port_adapters/install_upgrade/cables_and_attenuator/75-120ohm_cbl_e1_multichan_install/6728cabl.pdf#page=3) |
| BNC 75 Ω; SMB 75 Ω; F 75 Ω | 75 Ω | Имеются исполнения с номиналом 75 Ω для RG-59/RG-179. Каталог SMB различает семейства и габариты, в частности Mini-SMB. [Amphenol BNC](https://www.amphenolrf.com/en-us/assets/file/4067456650/#page=16) · [Amphenol Mini-SMB](https://www.amphenolrf.com/en-us/part/095-850-208-006/8057/) · [Amphenol F](https://www.amphenolrf.com/en-us/part/222124/1390/) |
| M8 D-coded Ethernet | Cat 5 | Phoenix Contact указывает CAT5 для 4-контактного D-coded M8. [Каталог производителя](https://www.phoenixcontact.com/assets/2018/interactive_ed/101_240487/epaper/1105064_EN_HQ_Neuheiten_2019-2.pdf#page=29) |
| M12 D-coded Ethernet | Cat 5; Cat 5e | Для M12 D-coded производитель отдельно специфицирует линии CAT5 и CAT5e, по две пары. [CAT5, 1476051](https://www.phoenixcontact.com/en-us/products/network-cable-nbc-p12msd-50-93e-p12msd-1476051) · [CAT5e, 1201758](https://www.phoenixcontact.com/en-us/products/data-cable-preassembled-nbc-m12msd-m12msd93f-1201758) |
| M12 X-coded Ethernet | Cat 6A | Проверено четырёхпарное исполнение X-coded CAT6A. [Phoenix Contact](https://www.phoenixcontact.com/en-pc/products/network-cable-nbc-m12msx-50-94f-m12mrx-1080726) |
| M12 Y-coded Ethernet | Без исходных разрешений | Исполнение разделяет контакты Ethernet и питания. Для всей гибридной линии требуется подтверждение конструкции. [Phoenix Contact](https://www.phoenixcontact.com/en-us/products/y-distributor-sac-8py-mym-fd-sh-1410630) |
| ix Industrial Type A | Cat 5e; Cat 6A | Руководство Hirose назначает Type A для Ethernet и указывает CAT5e/CAT6A. [Руководство Hirose](https://www.hirose.com/en/product/document?clcode=CL0251-0020-0-01&documentid=0001622569&documenttype=Guideline&lang=en&productname=IX30G-A-10S-CV%287.0%29%2801%29&series=IX#page=12) · [Допустимые кабели](https://www.hirose.com/en/product/en/pr/ix_industrial/applicable_cable_list/) |
| Mini I/O Type I; Mini I/O Type II | Cat 5e | TE перечисляет два типоразмера полевой установки и норму Cat 5e для исполнения Ethernet. [TE, 108-78955 и артикулы](https://www.te.com/content/dam/te-com/documents/industrial-automation-and-control/global/1-1773733-2_MINI_IO_FIELD_INSTALLABLE_FLYER.pdf#page=1) |
| DE-9 PROFIBUS; M12 B-coded PROFIBUS; M12 A-coded CAN | Без исходных разрешений | Для точных окончаний нужны семейства кабелей полевых шин с их номинальными параметрами. В исходном наборе отсутствуют отдельные PROFIBUS и CAN/DeviceNet. [PROFIBUS](https://www.profibus.com/fileadmin/media/wbt/WBT_Assembly_V10_Dec06/en/Seiten/2_2_0_Konfektionierung.html) · [Phoenix Contact](https://www.phoenixcontact.com/assets/9cd030b2-4cbc-4f64-a884-6a995fee9b1d/index.html) |
| SPE IEC 63171-1; SPE IEC 63171-2; SPE IEC 63171-4; SPE M8 IEC 63171-5; SPE M12 IEC 63171-5; SPE IEC 63171-6; SPE M12 Hybrid IEC 63171-7 coding 2 | Без исходных разрешений | Исходный каталог не выделяет однопарные кабели SPE. IEC 63171-7 coding 2 дополнительно предусматривает питание. [AEM, SPE](https://aemnetworks.com/wp-content/uploads/2024/02/App-Note-Introduction-to-Single-Pair-Ethernet-EN-V1.2-13FEB2024-1.pdf#page=7) · [Phoenix Contact](https://www.phoenixcontact.com/assets/ab3c4c66-4fe1-4620-9307-aaa911a89dbc/index.html) |
| LC Simplex; SC Simplex | OS2; OM1; OM2; OM3; OM4; ITU-T G.657 | UniCam и NPCP документируют отдельные окончания для перечисленных OS/OM. G.657 подтверждён как волокно в каталоге Optcore с LC/SC. [Corning NPCP](https://www.corning.com/catalog/coc/documents/product-family-specifications/pfss/n/en-US/no-polish-connectors_NAFTA_AEN.pdf#page=4) · [Corning UniCam](https://www.corning.com/catalog/coc/documents/standard-recommended-procedures/006-394.pdf#page=10) · [LC](https://www.optcore.net/product/lc-e2000-lsh-upc-singlemode-os2-simplex-fiber-patch-cable/) · [SC](https://www.optcore.net/product/sc-e2000lsh-9125-os2-singlemode-simplex-fiber-patch-cable/) |
| LC Duplex; SC Duplex | OS2; OM1; OM3; OM4; OM5; ITU-T G.652 | Corning даёт раздельный выбор LC/SC и кабели OS2/OM1/OM3/OM4, конкретное исполнение OM5. LG Optic документирует OS2 G.652D и варианты LC/SC. [Corning duplex](https://www.corning.com/catalog/coc/documents/brochures/LAN-2873-A4-BEN.pdf#page=2) · [Corning OM5](https://ecatalog.corning.com/optical-communications/IN/en/Fiber-Optic-Cable-Assemblies/Indoor-Cable-Assemblies/Two-Fiber-Indoor-Cable-Assemblies/Professional-2.0-mm-2-Fiber-Patch-Cord/p/055702V5Z20001M) · [LG Optic](https://www.lgoptic.com/en/optic-fiber/patchcord-duplex-os2-en/) |
| FC | OS2; OM2 | Каталог EasyLan включает FC с волокном OS2 и OM2. Допустимость отдельного одноволоконного окончания не зависит от числа таких окончаний на сборке. [EasyLan OS2](https://www.easylan.de/fileadmin/user_upload/easylan/pdfs/Gesamtkatalog_16_17/EasyLan_Gesamtkatalog_EN.pdf#page=145) · [EasyLan OM2](https://www.easylan.de/fileadmin/user_upload/easylan/pdfs/Gesamtkatalog_16_17/EasyLan_Gesamtkatalog_EN.pdf#page=149) |
| ST | OS2; OM1; OM2; OM3; OM4 | Corning показывает отдельные ST для OM1 и патч-корды с ST для OS2/OM3/OM4. OM2 подтверждён отдельно. [Corning](https://www.corning.com/catalog/coc/documents/selection-guides/LAN-2683-BEN.pdf#page=35) · [Corning OM1](https://www.corning.com/catalog/coc/documents/standard-recommended-procedures/006-394.pdf#page=10) · [EasyLan OM2](https://www.easylan.de/fileadmin/user_upload/easylan/pdfs/Gesamtkatalog_16_17/EasyLan_Gesamtkatalog_EN.pdf#page=149) |
| E-2000 Simplex; E-2000 Duplex | OS2; ITU-T G.657 | Конкретные одноволоконные и двухволоконные исполнения OS2 используют G.657.A2. [Optcore Simplex](https://www.optcore.net/product/e2000-e2000-simplex-singlemode-fiber-lszh/) · [Optcore Duplex](https://www.optcore.net/product/e2000a-e2000a-duplex-singlemode-fiber-lszh/) |
| DIN LSA | OS2 | В каталоге EasyLan описано исполнение DIN с отдельными разъёмами и линией OS2. [EasyLan](https://www.easylan.de/fileadmin/user_upload/easylan/pdfs/Gesamtkatalog_16_17/EasyLan_Gesamtkatalog_EN.pdf#page=145) |
| MU Simplex; MU Duplex; F-3000 Simplex; F-3000 Duplex; F-SMA 905; D4; Biconic; LX-5 Simplex; DMI | Без исходных разрешений | Подтверждена геометрия форматов. Для выбранных исполнений источники используют общие обозначения SM/MM, материал либо конструкцию разъёма. Связи с точной категорией в этот seed не включены. В частности название двухволоконной сборки с двумя отдельно установленными MU не доказывает применение двойной вставки MU. [IEC MU](https://cdn.standards.iteh.ai/samples/21770/73ea75f22cd04e3495efede3ba3728a6/IEC-61754-6-2022.pdf#page=11) · [FOA](https://www.foa.org/tech/connID.htm) · [Diamond](https://www.diamond-fo.com/en/products/connectors) |
| SC-RJ; MT-RJ; MIC FDDI; ESCON; VF-45; Opti-Jack | Без исходных разрешений | Для SC-RJ подтверждено исполнение POF, которого нет в исходных семействах. Для остальных форматов исходные документы подтверждают механику и семейства интерфейсов, без достаточной привязки к точной категории кабеля. [Phoenix SC-RJ](https://www.phoenixcontact.com/en-pc/products/fo-connectors-psm-set-scrj-dup-2-pof-2708656) · [FOA FOCIS](https://www.foa.org/tech/focis.html) |
| opticalCON DUO; opticalCON QUAD | Без исходных разрешений | Проприетарный корпус и исполнения определены по каталогу производителя. Привязка категории к отдельному LC вкладышу или к другой позиции opticalCON не подтверждает категорию исходного окончания. [Neutrik](https://www.neutrik.com/media/19862/download/opticalCON%20Product%20Catalogue.pdf?v=1#page=13) |
| CS Duplex | OS2; OM3; OM4; OM5 | Senko прямо перечисляет категории для CS. [Senko](https://www.senko.com/wp-content/uploads/2021/09/Application-Note-CS-SN.pdf#page=4) |
| SN Duplex; MDC Duplex | Без исходных разрешений | Компактный корпус и две позиции подтверждены. Перечень типов CS не перенесён на SN/MDC. [Corning VSFF](https://www.corning.com/catalog/coc/documents/presentations/The%20Road%20to%20800G.pdf#page=23) |
| MPO 8 (4+4) | OM4 | OCTO документирует феррулу с крайними группами 4+4 и волокно OM4. Связь относится к отдельному волокну и не разрешает сборку fan-out. [Rosenberger, позиции](https://www.rosenberger.com/fileadmin/content/osi/EN/Products_Services/FO-Cabling_Systems/Produktinfo_PreCONNECT_OCTO_MTP_oe.pdf#page=47) · [Rosenberger, OM4](https://osi.rosenberger.com/fileadmin/content/osi/EN/Products_Services/FO-Cabling_Systems/Produktinfo_PreCONNECT_OCTO_MTP_oe.pdf#page=19) |
| MPO 12 | OS2; OM3; OM4; OM5 | Спецификация производителя раскрывает типы волокна и стандартное исполнение MPO-12. [FS](https://resource.fs.com/mall/doc/20221112102959jq0zev.pdf#page=2) |
| MPO 16 | OS2; OM4 | В паспорте для MTP/MPO-16 прямо показаны OS2 и OM4. [FS](https://resource.fs.com/mall/resource/mtp-16-cable-datasheet.pdf#page=3) |
| MPO 24 | OS2; OM3 | Чертёж Neutrik связывает MTP-24 с OS2 и OM3. [Neutrik](https://www.neutrik.com/media/19170/download/Drawing%20MTP%2024%20patch%20cable.pdf?v=1#page=1) |
| MT 12; MPO 4; MPO 8 (1×8); MPO 32; MPO 48; MPO 72 | Без исходных разрешений | Сведения о числе волокон, рядах и ключах не связывают эти исполнения с точной категорией кабеля. Общее обозначение Base-8 само по себе не различает заселение феррул. [Smiths](https://www.smithsinterconnect.com/getattachment/283e1b36-9ff0-464b-aefa-fbc63a16537b/SINT_Fiber_Cables_USLetter_1-0.pdf#page=5) · [US Conec](https://www.usconec.com/products/mtp-connector-and-mt-ferrule-termination-tools-and-equipment-guide) |
| SN-MT 8; SN-MT 12; SN-MT 16; SN-MT 24; MMC 12; MMC 16; MMC 24; MXC 32; HE-2000 4; M17 MPO 4; M17 MPO 12; M17 MPO 24 | Без исходных разрешений | Число и шаг волокон, MT-феррула или наличие SM/MM не подтверждают точное семейство линии. Для защищённого M17 конфигурации стандартных MPO не перенесены автоматически. [Senko SN-MT](https://www.senko.com/product/sn-mt-connector/) · [US Conec MMC](https://www.usconec.com/media/hohfpwn1/mmc-brochure.pdf#page=4) · [US Conec MXC](https://www.usconec.com/products/mxc-connector-and-prizm-mt-ferrule-installation-modules-addendum) · [Diamond HE-2000](https://www.diamond-fo.com/en/he-2000-connector) · [Phoenix M17](https://www.phoenixcontact.com/assets/32a4964b-0799-461b-bfa7-faf7a82bae69/epaper/1803315_EN_Datensteckverbinder.pdf#page=59) |

## Все исходные CableType

| Семейство | Число отношений | Основание при отсутствии |
| --- | ---: | --- |
| Витая пара Cat 3 | 2 | См. основания для окончаний выше. |
| Витая пара Cat 4 | 1 | См. основания для окончаний выше. |
| Витая пара Cat 5 | 4 | См. основания для окончаний выше. |
| Витая пара Cat 5e | 5 | См. основания для окончаний выше. |
| Витая пара Cat 6 | 1 | См. основания для окончаний выше. |
| Витая пара Cat 6A | 3 | См. основания для окончаний выше. |
| Витая пара Cat 7 | 0 | Класс F требует отдельной проверки интерфейса системы. Маркировка кабеля и распространённый RJ45 не подтверждают оконцовывание с характеристиками класса F. |
| Витая пара Cat 7A | 0 | Для класса FA применимо то же ограничение. [Fluke, классы F/FA](https://www.flukenetworks.com/datacom-cabling/Versiv/dsx-cableanalyzer-series) |
| Витая пара Cat 8 | 1 | См. основания для окончаний выше. |
| Витая пара (категория неизвестна) | 0 | Категория и число пар не определены. |
| Коаксиальный кабель | 0 | Семейство без номинального сопротивления не позволяет предложить кабель для точного окончания 50 или 75 Ω. |
| Коаксиальный кабель 50 Ω | 2 | См. основания для окончаний выше. |
| Коаксиальный кабель 75 Ω | 3 | См. основания для окончаний выше. |
| Твинаксиальный кабель | 0 | Для подтверждённых в источнике 100-омных и иных twinax исполнений нет исходного точного окончания. [Belden 9272](https://www.belden.com/products/cable/coax-triax-cable/computer-instrumentation-cable/9272) |
| Медный кабель (тип неизвестен) | 0 | Конструкция не указана. |
| Оптический кабель OS1 | 0 | Отсутствует проверенное в рамках seed сочетание с точным исходным окончанием и явно указанным OS1. |
| Оптический кабель OS2 | 13 | См. основания для окончаний выше. |
| Оптический кабель ITU-T G.652 | 2 | См. основания для окончаний выше. |
| Оптический кабель ITU-T G.654 | 0 | Специальное одномодовое волокно. Связи OS2 или G.652 не распространяются автоматически. [ITU-T G.654](https://www.itu.int/ITU-T/recommendations/rec.aspx?rec=16061) |
| Оптический кабель ITU-T G.655 | 0 | Отдельный профиль дисперсии. Источник описывает волокно и линию, без связи с конкретным исходным окончанием. [ITU-T G.Sup40](https://www.itu.int/ITU-T/recommendations/rec.aspx?id=16154&lang=en) |
| Оптический кабель ITU-T G.657 | 4 | См. основания для окончаний выше. |
| Оптический кабель OM1 | 5 | См. основания для окончаний выше. |
| Оптический кабель OM2 | 4 | См. основания для окончаний выше. |
| Оптический кабель OM3 | 8 | См. основания для окончаний выше. |
| Оптический кабель OM4 | 9 | См. основания для окончаний выше. |
| Оптический кабель OM5 | 4 | См. основания для окончаний выше. |
| Одномодовый оптический кабель | 0 | Известный режим при неизвестной категории. Для начальных отношений выбраны документированные категории. |
| Многомодовый оптический кабель | 0 | Известный режим при неизвестной категории и возможных различиях сердцевины. |
| Оптический кабель (режим неизвестен) | 0 | Режим и конструкция не указаны. |

## Upgrade и физические границы

Нужны оба закреплённых UUID и точное совпадение исходной структуры. Удалённые и структурно изменённые строки пропускаются. Имена, описания, цвета и активность остаются пользовательскими данными. У архивного определения сохраняется признак архива. Ревизии изменяются только у определений, получивших новые связи. Событие library_seeded хранит фактически добавленные пары и смены ревизий.

Не выявлено пары точных окончаний, для которой одно из внесённых семейств было бы физически неприменимо как семейство при прочих равных. Выбор исполнения внутри широко определённой категории остаётся важен. Для коаксиала с неизвестным номиналом, полевых шин, однопарной и гибридной меди и части оптики отсутствие исходного отношения отражает пределы проверенных данных.
