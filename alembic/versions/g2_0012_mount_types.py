"""Create and seed separate transceiver mount and board bay catalogs."""

from uuid import UUID, uuid4

import sqlalchemy as sa
from alembic import op

revision = "g2_0012"
down_revision = "g2_0011"
branch_labels = None
depends_on = None

# Permanent identities. See docs/r02/mount-type-presets.md for the source of each definition.
MODULE_PORTS = (
    ("20f48e32-028e-4460-8e2f-0f40067ee249", "SFP",
     "Клетка базового SFP по механике SFF-8432. Включает форматы SFP+, SFP28 и SFP56 при том же посадочном интерфейсе.", "#146E73"),
    ("645f1f92-82c1-48bd-9b26-7fc66f16dbbd", "SFP-DD",
     "Клетка и удлинённый двухрядный интерфейс SFP-DD MSA.", "#176E88"),
    ("a7497bbb-d03c-4485-aa05-4b0aeb8e00bb", "DSFP",
     "Клетка DSFP MSA с контактным интерфейсом DSFP и собственными требованиями к фиксации.", "#237BAD"),
    ("c7af4de5-c4f2-44de-95e6-8373d2544c4c", "QSFP",
     "Клетка семейства QSFP по механике SFF-8661 и SFF-TA-1027, включая QSFP+, QSFP28, QSFP56, QSFP112 и QSFP224.", "#395DA2"),
    ("7e24dee9-cdf7-4814-93bf-c82b4a120019", "QSFP-DD",
     "Клетка с удлинённым двухрядным интерфейсом QSFP-DD MSA. Включает QSFP-DD800 и QSFP-DD1600.", "#4A57A8"),
    ("7f01fc2b-6d16-42c1-aaeb-11503f7e6098", "OSFP",
     "Клетка OSFP для стандартного корпуса модуля со встроенным радиатором.", "#664799"),
    ("4b8c8051-88f7-4cc4-b215-d816e67da36d", "OSFP-RHS",
     "Клетка OSFP с прижимным радиатором хоста и отдельным упором для плоского модуля по §12 OSFP MSA.", "#774795"),
    ("e07dc9fa-a3fa-45b6-9ce8-5dec3952c095", "OSFP-XD",
     "Клетка и разъём OSFP-XD с механическим ключом, отличным от OSFP.", "#8E4779"),
    ("d7fa3170-5535-404f-9045-7570101c90d4", "GBIC",
     "Историческое съёмное место GBIC по SFF-8053.", "#87513B"),
    ("883fc6ef-277a-45b5-8b74-15b5c5097c03", "XFP",
     "Клетка и разъём XFP с геометрией и защёлкой по INF-8077i.", "#805D24"),
    ("808cb8e6-d81a-4aa2-b81a-3e089e840b2d", "XENPAK",
     "Историческое место XENPAK с направляющими и креплением по INF-8474.", "#886222"),
    ("fcebfc7e-2ec4-4d99-9e71-a8970eecf069", "XPAK",
     "Место XPAK с собственным корпусом модуля и узлом фиксации по INF-8475.", "#786D24"),
    ("095da0c7-8b14-452d-a879-db16349cb96a", "X2",
     "Место X2 с укороченным относительно XENPAK верхним монтажом по INF-8476.", "#64752C"),
    ("089d2284-9290-421c-8d62-6f6a17c5c432", "CFP",
     "Крупное место CFP с направляющими и фиксацией по CFP Hardware MSA.", "#2F7648"),
    ("ddfa1912-3391-48a7-9f24-2e81512afd17", "CFP2",
     "Место CFP2 с корпусом, направляющими и разъёмом по CFP2 Hardware MSA.", "#28745F"),
    ("100a4165-cfe8-4054-9bea-52794b3dfc33", "CFP4",
     "Компактная клетка и краевой разъём по CFP4 Hardware MSA.", "#286C78"),
    ("a2807612-54d8-4ad0-a5a3-0d5589216a55", "CFP8",
     "Место CFP8 с собственной шириной и механической сборкой по CFP8 Hardware MSA.", "#315E84"),
    ("d0efb260-19eb-4adb-969b-fc0bcd31719c", "CXP",
     "Место оптического модуля CXP с экранированной клеткой по SFF-8617.", "#6D4F8E"),
    ("e4bfe423-fa5c-449c-a4f8-de29c26c1197", "CDFP Style 1",
     "Место модуля CDFP Style 1 с клеткой по CDFP MSA Rev. 3.", "#89566B"),
    ("cee0f8b5-7961-49f6-b42c-05ec2e340c87", "CDFP Style 2/3",
     "Клетка CDFP Style 2 и Style 3 с отличной от Style 1 глубиной сопряжения.", "#89566B"),
)

MODULE_BAYS = (
    ("e2b31b9a-d5ed-4b83-927c-0286f0a4d75e", "PCIe x1",
     "Слот PCI Express CEM с физической длиной разъёма x1 (36 контактов) для платы расширения.", "#385D99"),
    ("afaaa1ae-e031-43a0-a0e3-487f441b28f7", "PCIe x4",
     "Слот PCI Express CEM с физической длиной разъёма x4 (64 контактов) для платы расширения.", "#385D99"),
    ("6b379f31-4acf-4ffe-8c75-dc16fef7e608", "PCIe x8",
     "Слот PCI Express CEM с физической длиной разъёма x8 (98 контактов) для платы расширения.", "#385D99"),
    ("5d89e78a-d8a8-4053-86cb-d45d44616989", "PCIe x16",
     "Слот PCI Express CEM с физической длиной разъёма x16 (164 контактов) для платы расширения.", "#385D99"),
    ("51e31ad0-698d-40f9-ad7e-6b9feb22bae4", "PCIe Mini Card Full-Mini",
     "Место PCI Express Mini Card с креплением полноразмерной платы длиной 50,95 мм.", "#42689C"),
    ("3f30edda-1ce1-46d7-a342-8a796634734c", "PCIe Mini Card Half-Mini",
     "Место PCI Express Mini Card с креплением укороченной платы длиной 26,8 мм.", "#42689C"),
    ("68f7d7fe-60fb-4039-9525-a632cbd6814f", "M.2 Key A",
     "Посадочный разъём M.2 с механическим ключом A. Сверить длину платы и позицию крепления.", "#14716D"),
    ("3ad140a6-3fb5-464c-9e90-2bd7369431e5", "M.2 Key B",
     "Посадочный разъём M.2 с механическим ключом B. Сверить длину платы и позицию крепления.", "#14716D"),
    ("256b432c-1a6f-424e-aa5b-30ecbe33e279", "M.2 Key E",
     "Посадочный разъём M.2 с механическим ключом E. Сверить длину платы и позицию крепления.", "#14716D"),
    ("1c26a74e-a5a7-49f5-b271-7e4a061a49b3", "M.2 Key M",
     "Посадочный разъём M.2 с механическим ключом M. Сверить длину платы и позицию крепления.", "#14716D"),
    ("e3f124ad-b926-47bb-953d-088e9c96e82a", "PCI 32-bit Key 3.3 V",
     "Исторический слот PCI с коротким краевым разъёмом и механическим ключом 3.3 V.", "#86562B"),
    ("4d836fd5-d746-4acf-855e-9f0e33136adc", "PCI 32-bit Key 5 V",
     "Исторический слот PCI с коротким краевым разъёмом и механическим ключом 5 V.", "#86562B"),
    ("264edb11-0958-4824-9d38-f5f23a87c472", "PCI 64-bit Key 3.3 V",
     "Исторический слот PCI с удлинённым краевым разъёмом и механическим ключом 3.3 V.", "#86562B"),
    ("3ec5cd38-3749-4979-a834-770f5738be43", "PCI 64-bit Key 5 V",
     "Исторический слот PCI с удлинённым краевым разъёмом и механическим ключом 5 V.", "#86562B"),
    ("6e4e08dc-e3c1-4e81-9cab-0e867295e9d9", "ExpressCard/34",
     "Узкий слот ExpressCard шириной 34 мм с общим для ExpressCard краевым разъёмом.", "#815A31"),
    ("7b37a5d3-e1fa-4bdd-a323-d8358e790b60", "ExpressCard/54",
     "Слот ExpressCard шириной 54 мм с направляющей для узких карт ExpressCard/34.", "#815A31"),
    ("93c632f0-927d-4ceb-8f16-40a01c712008", "OCP NIC 3.0 SFF",
     "Место OCP NIC 3.0 с малой платой и обычной высотой лицевой панели.", "#594B99"),
    ("2dea3ff5-b88c-4002-861d-21dcd81a1620", "OCP NIC 3.0 TSFF",
     "Место OCP NIC 3.0 для малой платы с высокой лицевой панелью.", "#594B99"),
    ("9a0ed425-0f78-45ed-8994-47ab2cf81c93", "OCP NIC 3.0 DSFF",
     "Двойное место OCP NIC 3.0 с парой разъёмов по механике DSFF.", "#594B99"),
    ("5e7147f0-182c-4bb6-846d-5484ca55a6c4", "OCP NIC 3.0 TDSFF",
     "Двойное место OCP NIC 3.0 с парой разъёмов DSFF и высокой лицевой панелью.", "#594B99"),
    ("8d529eaf-4e28-4cb0-b866-0828cd3832a4", "OCP NIC 3.0 LFF",
     "Историческое большое место OCP NIC 3.0 с парой разъёмов по механике LFF.", "#594B99"),
    ("81b954bb-c3ea-4228-8ff6-54481ab34ea4", "OCP OAM",
     "Посадочное место OCP Accelerator Module на универсальной базовой плате с двумя разъёмами.", "#674A91"),
    ("4850e7f0-178c-43ef-b9c5-92d05757e231", "AdvancedTCA Front",
     "Фронтальное место для платы AdvancedTCA 8U глубиной 280 мм по PICMG 3.0.", "#32764F"),
    ("ba458bce-ba94-4d34-aa3c-08c8a422258d", "AdvancedTCA RTM",
     "Заднее место платы AdvancedTCA RTM 8U глубиной 70 мм с сопряжением в Zone 3.", "#32764F"),
    ("ea61b1af-8a39-4492-92e5-5a81503e2449", "AMC Single Compact",
     "Место AdvancedMC по PICMG AMC.0. Ширина — одинарная, высота лицевой панели — компактная.", "#40774C"),
    ("70059d10-47bd-4e86-b4c5-6e7651909b3d", "AMC Single Mid-size",
     "Место AdvancedMC по PICMG AMC.0. Ширина — одинарная, высота лицевой панели — средняя.", "#40774C"),
    ("b50d4f95-8516-4e7a-99a0-9e02edba5564", "AMC Single Full-size",
     "Место AdvancedMC по PICMG AMC.0. Ширина — одинарная, высота лицевой панели — полная.", "#40774C"),
    ("7c8f0dd7-f5e2-4e48-9574-a50a5375fb4a", "AMC Double Compact",
     "Место AdvancedMC по PICMG AMC.0. Ширина — двойная, высота лицевой панели — компактная.", "#40774C"),
    ("3f1a0a30-4a56-4074-9386-049c09889781", "AMC Double Mid-size",
     "Место AdvancedMC по PICMG AMC.0. Ширина — двойная, высота лицевой панели — средняя.", "#40774C"),
    ("43df140f-c3ac-4959-8af4-4d9fbc421dd8", "AMC Double Full-size",
     "Место AdvancedMC по PICMG AMC.0. Ширина — двойная, высота лицевой панели — полная.", "#40774C"),
    ("0bff24eb-100b-4767-b215-70c0528724bb", "CompactPCI 3U",
     "Место платы Eurocard 3U с направляющими и разъёмами объединительной панели CompactPCI.", "#635C38"),
    ("cdaaf6e8-a747-4d1e-a687-a091d2caa780", "CompactPCI 6U",
     "Место платы Eurocard 6U с направляющими и разъёмами объединительной панели CompactPCI.", "#635C38"),
    ("482f1cc7-dcce-4264-b7af-6952ea1c3285", "CompactPCI Serial 3U",
     "Место платы Eurocard 3U с направляющими и разъёмами объединительной панели CompactPCI Serial.", "#635C38"),
    ("9955e0ae-c0cc-4d44-a699-11e4a1dbafe3", "CompactPCI Serial 6U",
     "Место платы Eurocard 6U с направляющими и разъёмами объединительной панели CompactPCI Serial.", "#635C38"),
    ("ec0b2ea1-9f91-4787-9a64-05868a55db9f", "VPX 3U",
     "Место платы Eurocard 3U с направляющими и разъёмами объединительной панели VPX.", "#445B78"),
    ("3e4f93c5-068c-4743-86c9-a8daa6e8941e", "VPX 6U",
     "Место платы Eurocard 6U с направляющими и разъёмами объединительной панели VPX.", "#445B78"),
    ("d95e7be1-130a-4378-9e2e-9aadc7788643", "PMC",
     "Место мезонинной платы PCI Mezzanine Card по IEEE 1386.1 с соединителями семейства P1–P4.", "#3D5985"),
    ("7c937e7d-4965-4de0-bc2c-65a9948a3a4b", "XMC",
     "Место мезонинной платы по ANSI/VITA 42.0 с соединителями семейства P15/P16.", "#3D5985"),
    ("5c10f696-b381-4e17-9f53-770b78c691eb", "XMC+",
     "Место XMC+ с изменённым соединителем по ANSI/VITA 88.0.", "#3D5985"),
    ("73cb2695-d5ef-494f-b8d7-4b068455a794", "FMC LPC",
     "Место FPGA Mezzanine Card по VITA 57.1 с соединителем LPC.", "#246C79"),
    ("1cbbf9cf-1228-4f36-b523-434e70a55017", "FMC HPC",
     "Место FPGA Mezzanine Card по VITA 57.1 с соединителем HPC.", "#246C79"),
    ("5ec6b483-ac39-4a3d-adf3-9b38bdbc14b5", "FMC+ HSPC",
     "Место FPGA Mezzanine Card Plus с основным соединителем HSPC по VITA 57.4.", "#246C79"),
    ("2d6dab0b-4390-48eb-a3c5-b9ca82d5ddee", "Cisco NIM (ISR 4000)",
     "Фронтальное место Network Interface Module на Cisco ISR 4000 по руководству по установке.", "#835073"),
    ("629919dc-f4a3-42d9-92d4-6acb4eaf72b1", "Cisco SM-X (ISR 4000)",
     "Одинарное фронтальное место Enhanced Service Module на Cisco ISR 4000.", "#835073"),
)


def upgrade() -> None:
    for kind, presets in (("module_port_type", MODULE_PORTS), ("module_bay_type", MODULE_BAYS)):
        table = op.create_table(
            kind + "s",
            sa.Column("id", sa.Uuid(), primary_key=True),
            sa.Column("name", sa.String(255), nullable=False),
            sa.Column("description", sa.Text()),
            sa.Column("color", sa.String(7), nullable=False),
            sa.Column("active", sa.Boolean(), nullable=False),
            sa.Column("revision", sa.Uuid(), nullable=False),
            sa.CheckConstraint("color ~ '^#[0-9A-F]{6}$'", name=f"ck_{kind}_color"),
        )
        op.create_index(f"ix_{kind}_name", table.name, ["name", "id"])
        op.create_index(f"ix_{kind}_state_name", table.name, ["active", "name", "id"])
        op.bulk_insert(table, [
            {"id": UUID(identity), "name": name, "description": description,
             "color": color, "active": True, "revision": uuid4()}
            for identity, name, description, color in presets
        ])


def downgrade() -> None:
    raise RuntimeError("g2_0012 contains persistent library data. Use forward migrations.")
