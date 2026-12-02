# Физическая связность L1

**CURRENT:** G1 CLOSED/ACCEPTED в пределах текущего implicit workspace. [Свидетельства инженерной приёмки](https://github.com/scvarr/netmap/blob/848a21f3753ea0974f3d6f9706213f52da5aebad/docs/L1_CONNECTIVITY.md#L707-L755) · [G1-VERIFY-01](https://github.com/scvarr/netmap/blob/848a21f3753ea0974f3d6f9706213f52da5aebad/docs/audits/g1-verify-01.md).

## DECIDED TARGET

[Коммутация](contracts/05-connectivity.md) определяет разводку экземпляра, точную адресацию, Cable и reconnect. [Каталоги](contracts/03-catalogs.md) и [оборудование](contracts/04-equipment.md) задают конструктивные ограничения, reconcile и lifecycle. [Диагностика](contracts/07-diagnostics.md) задаёт локальное и составное evidence и оптические статусы.

## Проверка

[Регрессии G1](acceptance/G1_REGRESSIONS.md) задают применимость L1-O1–10 и изменения CA-01/13/23/33/35/43. [Эталонная сеть](L1_REFERENCE_NETWORK.md) задаёт топологию и ожидаемые точные пути. [Исторические команды CAT-D-SIMPLIFY-01](https://github.com/scvarr/netmap/blob/848a21f3753ea0974f3d6f9706213f52da5aebad/docs/L1_CONNECTIVITY.md#L854-L888) относятся к изолированному тестовому проекту.
