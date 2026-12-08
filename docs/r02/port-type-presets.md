# Начальный набор PortType

`g2_0011` добавляет **77 определений**. Перечень описывает проверенные исполнения и открыт для пополнения обычными операциями справочника. Постоянные UUID и начальные цвета зафиксированы в [ревизии Alembic](../../alembic/versions/g2_0011_port_type_presets.py). Цвет — метаданные оформления NetMap.

Канал — минимальная отдельно адресуемая единица физической связности окончания. Для одного медного линка обозначение `1` относится ко всему линку. Контакты, дифференциальные пары интегрированного линка, экран и отдельные контакты питания в число каналов не входят. Для волокон NetMap использует `1` для simplex и `A, B` для duplex. В многоволоконных исполнениях перечислены только используемые волокна в порядке окончания. Диапазон `1…N` задаёт номера укомплектованных волокон NetMap. В `MPO 8 (4+4)` сохранены именно позиции 12-позиционной феррулы. Эти обозначения не задают полярность кабеля, TX/RX, распиновку или правила совместимости.

Миграция вставляет записи по новым UUID и фиксирует одно системное событие `library_seeded` без инициатора и UUID пользовательского намерения. Аудит и записи фиксируются в транзакции миграции. Пользовательские записи с таким же именем сохраняются. Редактирование, архивирование, разархивирование и удаление пресетов используют обычный lifecycle. Запуск приложения и повторный `upgrade head` отсутствующие строки не восстанавливают.

Обозначения A/B согласуются с [принятой терминологией FOA для duplex](https://www.foa.org/tech/tia568b3.htm). Для MPO с полностью заселёнными рядами номера идут в порядке волокон в рядах, как показано на [схеме Smiths Interconnect](https://www.smithsinterconnect.com/getattachment/283e1b36-9ff0-464b-aefa-fbc63a16537b/SINT_Fiber_Cables_USLetter_1-0.pdf#page=5). MTP указан в источниках как реализация MPO и в наборе представлен соответствующими физическими исполнениями MPO.

## Классические и исторические медные

| Тип | Каналы | Источник |
| --- | --- | --- |
| RJ45 | 1 | [Cisco Ethernet](https://www.cisco.com/c/en/us/td/docs/routers/access/interfaces/nm/hardware/installation/guide/ConntEth.pdf) |
| BNC 50 Ω | 1 | [National Semiconductor](https://archive.decromancer.ca/bitsavers.org/components/national/_dataBooks/1990_National_Data_Communications_LAN_UARTs_Handbook.pdf#page=130) |
| N 50 Ω | 1 | [National Semiconductor](https://archive.decromancer.ca/bitsavers.org/components/national/_dataBooks/1990_National_Data_Communications_LAN_UARTs_Handbook.pdf#page=130) |
| AUI DA-15 | 1 | [Cisco Ethernet](https://www.cisco.com/c/en/us/td/docs/routers/access/interfaces/nm/hardware/installation/guide/ConntEth.pdf) |
| DE-9 Token Ring | 1 | [Cisco Ethernet](https://www.cisco.com/c/en/us/td/docs/routers/access/interfaces/nm/hardware/installation/guide/ConntEth.pdf) |
| RJ-48C | 1 | [Cisco WAN](https://www.cisco.com/c/en/us/td/docs/routers/access/2900/hardware/installation/guide/Hardware_Installation_Guide/Install_Connect.html) |
| BNC 75 Ω | 1 | [Cisco WAN](https://www.cisco.com/c/en/us/td/docs/routers/access/2900/hardware/installation/guide/Hardware_Installation_Guide/Install_Connect.html) |
| SMB 75 Ω | 1 | [Cisco ONS](https://www.cisco.com/c/en/us/td/docs/optical/15000r9_0/15454/sonet/reference/guide/454a90_ref/454a90_hwspecs.pdf#page=21) |
| F 75 Ω | 1 | [Cisco DOCSIS](https://www.cisco.com/en/US/docs/cable/modems/ubr905/installation/guide/hig905ov.html) |

## Промышленная медь

| Тип | Каналы | Источник |
| --- | --- | --- |
| M8 D-coded Ethernet | 1 | [Hirose](https://www.hirose.com/en/product/document?clcode=CL0251-0020-0-01&documentid=0001622569&documenttype=Guideline&lang=en&productname=IX30G-A-10S-CV%287.0%29%2801%29&series=IX#page=12) |
| M12 D-coded Ethernet | 1 | [Hirose](https://www.hirose.com/en/product/document?clcode=CL0251-0020-0-01&documentid=0001622569&documenttype=Guideline&lang=en&productname=IX30G-A-10S-CV%287.0%29%2801%29&series=IX#page=12) |
| M12 X-coded Ethernet | 1 | [Hirose](https://www.hirose.com/en/product/document?clcode=CL0251-0020-0-01&documentid=0001622569&documenttype=Guideline&lang=en&productname=IX30G-A-10S-CV%287.0%29%2801%29&series=IX#page=12) |
| M12 Y-coded Ethernet | 1 | [Phoenix Y](https://www.phoenixcontact.com/en-us/products/y-distributor-sac-8py-mym-fd-sh-1410630) |
| ix Industrial Type A | 1 | [Hirose](https://www.hirose.com/en/product/document?clcode=CL0251-0020-0-01&documentid=0001622569&documenttype=Guideline&lang=en&productname=IX30G-A-10S-CV%287.0%29%2801%29&series=IX#page=12) |
| Mini I/O Type I | 1 | [TE Mini I/O](https://www.te.com/en/products/connectors/modular-jacks-plugs/industrial-mini-i-o-connectors.html) |
| Mini I/O Type II | 1 | [TE Mini I/O](https://www.te.com/en/products/connectors/modular-jacks-plugs/industrial-mini-i-o-connectors.html) |
| DE-9 PROFIBUS | 1 | [PROFIBUS](https://www.profibus.com/fileadmin/media/wbt/WBT_Assembly_V10_Dec06/en/Seiten/2_2_0_Konfektionierung.html) |
| M12 B-coded PROFIBUS | 1 | [Phoenix M12](https://www.phoenixcontact.com/assets/9cd030b2-4cbc-4f64-a884-6a995fee9b1d/index.html) |
| M12 A-coded CAN | 1 | [Phoenix M12](https://www.phoenixcontact.com/assets/9cd030b2-4cbc-4f64-a884-6a995fee9b1d/index.html) |

## Single Pair Ethernet

| Тип | Каналы | Источник |
| --- | --- | --- |
| SPE IEC 63171-1 | 1 | [AEM SPE](https://aemnetworks.com/wp-content/uploads/2024/02/App-Note-Introduction-to-Single-Pair-Ethernet-EN-V1.2-13FEB2024-1.pdf#page=7) |
| SPE IEC 63171-2 | 1 | [Phoenix SPE](https://www.phoenixcontact.com/assets/ab3c4c66-4fe1-4620-9307-aaa911a89dbc/index.html) |
| SPE IEC 63171-4 | 1 | [AEM SPE](https://aemnetworks.com/wp-content/uploads/2024/02/App-Note-Introduction-to-Single-Pair-Ethernet-EN-V1.2-13FEB2024-1.pdf#page=7) |
| SPE M8 IEC 63171-5 | 1 | [Phoenix SPE](https://www.phoenixcontact.com/assets/ab3c4c66-4fe1-4620-9307-aaa911a89dbc/index.html) |
| SPE M12 IEC 63171-5 | 1 | [Phoenix SPE](https://www.phoenixcontact.com/assets/ab3c4c66-4fe1-4620-9307-aaa911a89dbc/index.html) |
| SPE IEC 63171-6 | 1 | [HARTING SPE](https://www.harting.com/en-NO/s/harting-t1-industrial) |
| SPE M12 Hybrid IEC 63171-7 coding 2 | 1 | [Phoenix SPE](https://www.phoenixcontact.com/assets/ab3c4c66-4fe1-4620-9307-aaa911a89dbc/index.html) |

## Одноволоконные оптические

| Тип | Каналы | Источник |
| --- | --- | --- |
| LC Simplex | 1 | [FOA](https://www.foa.org/tech/connID.htm) |
| SC Simplex | 1 | [FOA](https://www.foa.org/tech/connID.htm) |
| FC | 1 | [Diamond](https://www.diamond-fo.com/en/products/connectors) |
| ST | 1 | [FOA](https://www.foa.org/tech/connID.htm) |
| MU Simplex | 1 | [IEC MU](https://cdn.standards.iteh.ai/samples/21770/73ea75f22cd04e3495efede3ba3728a6/IEC-61754-6-2022.pdf#page=11) |
| E-2000 Simplex | 1 | [Diamond](https://www.diamond-fo.com/en/products/connectors) |
| F-3000 Simplex | 1 | [Diamond Duplex](https://www.diamond-fo.com/media/bss/productattachment/Special-Adapters-for-DIAMOND-connectors.pdf#page=2) |
| DIN LSA | 1 | [Diamond DIN](https://www.diamond-fo.com/media/bss/productattachment/DS_PM_e_11_25.pdf#page=3) |
| F-SMA 905 | 1 | [FOA](https://www.foa.org/tech/connID.htm) |
| D4 | 1 | [FOA](https://www.foa.org/tech/connID.htm) |
| Biconic | 1 | [FOA](https://www.foa.org/tech/connID.htm) |
| LX-5 Simplex | 1 | [FOA](https://www.foa.org/tech/connID.htm) |
| DMI | 1 | [Diamond](https://www.diamond-fo.com/en/products/connectors) |

## Двухволоконные оптические

| Тип | Каналы | Источник |
| --- | --- | --- |
| LC Duplex | A, B | [FOA](https://www.foa.org/tech/connID.htm) |
| SC Duplex | A, B | [FOA](https://www.foa.org/tech/connID.htm) |
| MU Duplex | A, B | [IEC MU](https://cdn.standards.iteh.ai/samples/21770/73ea75f22cd04e3495efede3ba3728a6/IEC-61754-6-2022.pdf#page=11) |
| E-2000 Duplex | A, B | [Diamond Duplex](https://www.diamond-fo.com/media/bss/productattachment/Special-Adapters-for-DIAMOND-connectors.pdf#page=2) |
| F-3000 Duplex | A, B | [Diamond Duplex](https://www.diamond-fo.com/media/bss/productattachment/Special-Adapters-for-DIAMOND-connectors.pdf#page=2) |
| SC-RJ | A, B | [Phoenix SC-RJ](https://www.phoenixcontact.com/en-pc/products/fo-connectors-psm-set-scrj-dup-2-pof-2708656) |
| MT-RJ | A, B | [FOA FOCIS](https://www.foa.org/tech/focis.html) |
| MIC FDDI | A, B | [FOA](https://www.foa.org/tech/connID.htm) |
| ESCON | A, B | [FOA](https://www.foa.org/tech/connID.htm) |
| VF-45 | A, B | [FOA FOCIS](https://www.foa.org/tech/focis.html) |
| Opti-Jack | A, B | [FOA FOCIS](https://www.foa.org/tech/focis.html) |
| opticalCON DUO | A, B | [Neutrik](https://www.neutrik.com/media/19862/download/opticalCON%20Product%20Catalogue.pdf?v=1#page=13) |

## Компактные оптические VSFF

| Тип | Каналы | Источник |
| --- | --- | --- |
| CS Duplex | A, B | [Corning VSFF](https://www.corning.com/catalog/coc/documents/presentations/The%20Road%20to%20800G.pdf#page=23) |
| SN Duplex | A, B | [Corning VSFF](https://www.corning.com/catalog/coc/documents/presentations/The%20Road%20to%20800G.pdf#page=23) |
| MDC Duplex | A, B | [Corning VSFF](https://www.corning.com/catalog/coc/documents/presentations/The%20Road%20to%20800G.pdf#page=23) |

## Многоволоконные оптические

| Тип | Каналы | Источник |
| --- | --- | --- |
| MT 12 | 1…12 | [Smiths](https://www.smithsinterconnect.com/getattachment/283e1b36-9ff0-464b-aefa-fbc63a16537b/SINT_Fiber_Cables_USLetter_1-0.pdf#page=5) |
| MPO 4 | 1…4 | [US Conec MPO](https://www.usconec.com/products/mtp-connector-and-mt-ferrule-termination-tools-and-equipment-guide) |
| MPO 8 (1×8) | 1…8 | [US Conec MPO](https://www.usconec.com/products/mtp-connector-and-mt-ferrule-termination-tools-and-equipment-guide) |
| MPO 8 (4+4) | 1, 2, 3, 4, 9, 10, 11, 12 | [Rosenberger OCTO](https://www.rosenberger.com/fileadmin/content/osi/EN/Products_Services/FO-Cabling_Systems/Produktinfo_PreCONNECT_OCTO_MTP_oe.pdf#page=47) |
| MPO 12 | 1…12 | [US Conec MPO](https://www.usconec.com/products/mtp-connector-and-mt-ferrule-termination-tools-and-equipment-guide) |
| MPO 16 | 1…16 | [US Conec MPO](https://www.usconec.com/products/mtp-connector-and-mt-ferrule-termination-tools-and-equipment-guide) |
| MPO 24 | 1…24 | [US Conec MPO](https://www.usconec.com/products/mtp-connector-and-mt-ferrule-termination-tools-and-equipment-guide) |
| MPO 32 | 1…32 | [US Conec MPO](https://www.usconec.com/products/mtp-connector-and-mt-ferrule-termination-tools-and-equipment-guide) |
| MPO 48 | 1…48 | [US Conec MPO](https://www.usconec.com/products/mtp-connector-and-mt-ferrule-termination-tools-and-equipment-guide) |
| MPO 72 | 1…72 | [US Conec MPO](https://www.usconec.com/products/mtp-connector-and-mt-ferrule-termination-tools-and-equipment-guide) |
| SN-MT 8 | 1…8 | [SENKO SN-MT](https://www.senko.com/product/sn-mt-connector/) |
| SN-MT 12 | 1…12 | [SENKO SN-MT 250 µm](https://www.senko.com/wp-content/uploads/2026/02/Data-Sheet_SN-MT-Connector-250um.pdf#page=3) |
| SN-MT 16 | 1…16 | [SENKO SN-MT](https://www.senko.com/product/sn-mt-connector/) |
| SN-MT 24 | 1…24 | [SENKO SN-MT 250 µm](https://www.senko.com/wp-content/uploads/2026/02/Data-Sheet_SN-MT-Connector-250um.pdf#page=3) |
| MMC 12 | 1…12 | [US Conec MMC](https://www.usconec.com/media/hohfpwn1/mmc-brochure.pdf#page=4) |
| MMC 16 | 1…16 | [US Conec MMC](https://www.usconec.com/media/hohfpwn1/mmc-brochure.pdf#page=4) |
| MMC 24 | 1…24 | [US Conec MMC](https://www.usconec.com/media/hohfpwn1/mmc-brochure.pdf#page=4) |
| MXC 32 | 1…32 | [US Conec MXC](https://www.usconec.com/products/mxc-connector-and-prizm-mt-ferrule-installation-modules-addendum) |
| HE-2000 4 | 1…4 | [Diamond HE-2000](https://www.diamond-fo.com/en/he-2000-connector) |
| M17 MPO 4 | 1…4 | [Phoenix M17](https://www.phoenixcontact.com/assets/32a4964b-0799-461b-bfa7-faf7a82bae69/epaper/1803315_EN_Datensteckverbinder.pdf#page=59) |
| M17 MPO 12 | 1…12 | [Phoenix M17](https://www.phoenixcontact.com/assets/32a4964b-0799-461b-bfa7-faf7a82bae69/epaper/1803315_EN_Datensteckverbinder.pdf#page=59) |
| M17 MPO 24 | 1…24 | [Phoenix M17](https://www.phoenixcontact.com/assets/32a4964b-0799-461b-bfa7-faf7a82bae69/epaper/1803315_EN_Datensteckverbinder.pdf#page=59) |
| opticalCON QUAD | 1…4 | [Neutrik](https://www.neutrik.com/media/19862/download/opticalCON%20Product%20Catalogue.pdf?v=1#page=13) |
