# Эталонная сеть L1

**DECIDED TARGET · fixture для G2.** Развернуть независимые Workspace и проверить изоляцию чтения, записи, поиска, экспорта и exact trace. Повторить trace при изменении membership, collapse и FACE, включая окончания вне карты. Сверить точные anchors на многопозиционном оборудовании и routing через две и три стойки.

Отдельно проверить 48×48, перестановки reconnect, SM/MM, NO_FIBER и неизвестность, exact/group/branch/cycle, составное evidence и provenance. Проверить перенос действующих и применённых исторических ревизий, явные конфликты, отказ при отзыве прав и эксплуатационные процедуры на изолированной копии. См. [PORT/OPS и сценарии](acceptance/ACCEPTANCE.md), включая OPS-06 NOT APPLICABLE.

## Синтетический стенд и локальные ключи

Все модели синтетические, без vendor specifications. Ключи ниже — стабильные
ключи сценария, не UUID, имена или координаты. Диапазоны раскрываются включительно;
каждая пара в диапазоне — отдельное определение/соединение, если не указано иначе.
Location hierarchy: site → F02 → room201, corridor, comm → F02-R01 (под comm);
site → F01 → serverroom → F01-R01, F01-R02, F01-R03.

| Location | Ключи PhysicalObject и BaseTemplate |
|---|---|
| room201 | pc: BT-PC; phone: BT-PHONE; printer: BT-PRINTER; outlet: BT-OUTLET3 |
| corridor | ap: BT-AP |
| F02-R01 | access: BT-ACCESS; patch02: BT-PATCH; odf02: BT-ODF24; pair02: BT-PAIR4 |
| F01-R01 | srv1, srv2: BT-SERVER |
| F01-R02 | storage: BT-STORAGE; shelf1, shelf2: BT-SHELF; nas: BT-NAS |
| F01-R03 | core: BT-CORE; optical: BT-OPTICAL; opticalSwitch: BT-OPTICAL-SWITCH; sanA, sanB: BT-SAN; router: BT-ROUTER; firewall: BT-FW; mgmt: BT-MGMT; odf01: BT-ODF24; patch01: BT-PATCH; pair01: BT-PAIR4 |

### Определения портов и модулей

Все неоговорённые endpoints имеют capacity 1. NETWORK_PORT активен и имеет
NetworkInterface; пассивные endpoints — CONNECTION_POINT без interface.
Пассивные ODF, патч-панели и кроссы проводят только через явно заданные internal
mappings. PortType keys: pt-rj45, pt-fiber, pt-multipair, pt-pair-terminal, pt-fc.
| BaseTemplate / ModuleTemplate | Порты, места и явная внутренняя continuity |
|---|---|
| BT-PC, BT-PHONE, BT-PRINTER, BT-AP | eth: pt-rj45 NETWORK_PORT |
| BT-OUTLET3 | front1..3, rear1..3 RJ45; rear i/1 ↔ front i/1 |
| BT-PATCH | front1..8, rear1..8 RJ45; rear i/1 ↔ front i/1 |
| BT-ACCESS | eth1..8 RJ45 NETWORK_PORT; opt1..2 fiber NETWORK_PORT |
| BT-ODF24 | rear capacity 24 fiber; front1..24 fiber; rear/i ↔ front i/1, 24 отдельных internal Connections |
| BT-PAIR4 | rear capacity 4 multipair; front1..4 pt-pair-terminal — пассивные окончания целых пар; rear/i ↔ front i/1 |
| BT-SERVER | два места nic, hba с capacity/count для одной установки каждого; встроенный mgmt RJ45 NETWORK_PORT |
| MT-NIC | eth1..2 RJ45 NETWORK_PORT; установка nic в каждом srv |
| MT-HBA | a, b FC NETWORK_PORT; установка hba в каждом srv |
| BT-STORAGE | controllerA.fcA/fcB и controllerB.fcA/fcB FC NETWORK_PORT; mgmt RJ45; контроллеры — явно именованные секции синтетического корпуса |
| BT-SHELF | inventory-only корпус, физические SAS endpoints/связи не создаются |
| BT-NAS | eth1..2 и mgmt RJ45 NETWORK_PORT |
| BT-CORE | eth1..8 RJ45, opt1..4 fiber NETWORK_PORT |
| BT-OPTICAL | пассивный оптический кросс: in1..2, out1..2 fiber CONNECTION_POINT; in i/1 ↔ out i/1 |
| BT-OPTICAL-SWITCH | opt1..2 fiber NETWORK_PORT; internal continuity между портами отсутствует |
| BT-SAN | fc1..8 FC NETWORK_PORT; mgmt RJ45 NETWORK_PORT |
| BT-ROUTER, BT-FW | eth1..4 RJ45 NETWORK_PORT |
| BT-MGMT | eth1..12 RJ45 NETWORK_PORT |

Многопарный сценарий проверяет пассивную continuity целых пар между блоками,
не RJ45 Ethernet и не проводники внутри RJ45. front1..4 — реальные пассивные
окончания пар; дополнительные Ethernet patch cords к ним не создаются.

ModuleTemplate internal continuity не требуется этим активным NIC/HBA;
его поддержка не выводится из BaseTemplate materialization. NIC/HBA в стенде
предоставляют собственные NetworkInterface. Стенд не проверяет рекурсивные
установки, сменные трансиверы или аппаратные режимы QSFP.

### Точные внешние связи

Backbone состоит из 20 отдельных Cable с собственными Connections и mappings.
Метки CAB01/1/24 … CAB01/20/24 документируют общую оболочку и номера волокон.

Каждая строка/элемент диапазона имеет Cable key, производный от указанного ключа
строки и индекса. Для capacity 1 mapping всегда 1→1. У внутренних связей выше
нет Cable. REACHABLE ниже означает задокументированную continuity по canonical
evidence.

| Cable key | Endpoints / mapping |
|---|---|
| desk.i (i=1..3) | pc.eth, phone.eth, printer.eth соответственно → outlet.front i |
| horizontal.i (1..3) | outlet.rear i → patch02.rear i |
| access.i (1..3) | patch02.front i → access.eth i |
| ap-link | ap.eth → patch02.rear4 |
| ap-patch | patch02.front4 → access.eth4 |
| backbone.i (1..20) | odf02.rear/i → odf01.rear/j; j=2 для i=1, j=1 для i=2, j=i для 3..20 |
| uplink02.i (1..2) | access.opt i → odf02.front i |
| uplink01.i (1..2) | odf01.front i → optical.in i |
| core-opt.i (1..2) | optical.out i → core.opt i |
| multipair.i (i=1,3) | pair02.rear/i → pair01.rear/(4−i); members 2,4 свободны |
| optical-switch-in | core.opt3 → opticalSwitch.opt1 |
| optical-switch-out | opticalSwitch.opt2 → core.opt4 |
| srv-eth.i (1..2) | srv i.nic.eth1 → patch01.rear i |
| srv-core.i (1..2) | patch01.front i → core.eth i |
| san-a.i (1..2) | srv i.hba.a → sanA.fc i |
| san-b.i (1..2) | srv i.hba.b → sanB.fc i |
| storage-a.i (1..2) | controllerA.fcA, controllerB.fcA → sanA.fc3, fc4 соответственно |
| storage-b.i (1..2) | controllerA.fcB, controllerB.fcB → sanB.fc3, fc4 соответственно |
| nas-core | nas.eth1 → core.eth3 |
| edge-core | core.eth4 → router.eth1 |
| edge-fw | router.eth2 → firewall.eth1 |
| management.i (1..5) | srv1.mgmt, srv2.mgmt, storage.mgmt, sanA.mgmt, sanB.mgmt → mgmt.eth2..6 |

SAN Fabric A/B физически независимы: никаких A↔B связей. B — подключённый
резервный путь, не ошибка полноты. sanA/B.fc5..8 и srv1/2.nic.eth2 свободны.
Backbone 3..20 подключены как резервные волокна без активных окончаний;
21..24 свободны. Неполный mapping не дополняется автоматически.

## Приёмка и evidence — будущий запуск

- pc.eth → access.eth1: REACHABLE через outlet и patch02, точные refs всех
  Connection/ConnectionMember/Cable и members; printer не попадает в evidence.
- access.opt1 → core.opt2: REACHABLE через backbone 1→2 и optical канал 2;
  access.opt1 → core.opt1 не имеет подтверждённого пути (UNKNOWN). Evidence
  успешного пути включает оба ODF, backbone member 1→2 и явный internal mapping
  optical.in2/1→out2/1. core.opt3→opticalSwitch.opt1 и opticalSwitch.opt2→core.opt4
  по отдельности REACHABLE; core.opt3→core.opt4 через opticalSwitch — UNKNOWN:
  активные NETWORK_PORT завершают L1, transit, conversion и L2 forwarding не выводятся.
- rear/i → front i/1 каждого ODF: только указанный member, без соседних front.
  Backbone member21 и multipair member2 не дают пути; это свободные каналы.
- pair02.front1/1 → pair01.front3/1: REACHABLE через internal rear/1,
  один Cable multipair с mapping 1→3 и internal rear/3 противоположного блока.
  Evidence содержит эти members, internal Connections и внешний Cable/Connection.
  pair02.front3/1→pair01.front1/1 — отдельный путь mapping 3→1;
  pair02.front1/1→pair01.front1/1 и pair02.front2/1→pair01.front2/1 — UNKNOWN, без
  автоматического дополнения и без Ethernet-коммутаторов в evidence.
- srv1.hba.a → sanA.fc1 и hba.b → sanB.fc1: отдельные evidence.
  Через SAN switch к storage L1 transit нет, как и через access/core/router/firewall.
  Физическая connected резервная B не означает автоматический failover или L2/L3.
- Повторная внешняя занятость member, индекс вне capacity, повтор member внутри
  mapping, связь между Workspace отклоняются атомарно, прежние связи сохраняются.
- Внешний lifecycle: preview create/edit permutation/subset, конфликт без частичной
  записи. Disconnect `backbone.1` удаляет его Cable и внешнюю continuity,
  сохраняя соседние волокна и internal ODF mappings. Повторное создание даёт
  новой линии собственную identity.
- Save/reload сохраняет IDs, capacities, mappings, установки, типы и evidence;
  смена компоновки сохраняет топологию. Два Workspace с одинаковыми labels независимы.
- Portable roundtrip сохраняет требуемые определения и фактически применённые ревизии; неизвестный тип требует решения,
  неподдерживаемый editor/version явно отклоняет файл, ошибка не оставляет записей.

Полный стенд запускается для итоговой интеграционной приёмки после появления
необходимых инженерных и продуктовых возможностей, включая выбор внешних members, exact trace, изоляцию Workspace и переносимые определения. До этого используются
небольшие targeted fixtures. Недоступный пользовательский шаг фиксируется как
blocker. Подготовка данных через API или fixture builder сама по себе не
подтверждает пользовательский authoring/write.


Сменные трансиверы, LC Duplex и аппаратные режимы QSFP проверяются по [регрессиям G1](acceptance/G1_REGRESSIONS.md). Demo initialization остаётся отдельной возможностью.
