"""Load verified starting PortType definitions once."""

from uuid import UUID, uuid4

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "g2_0011"
down_revision = "g2_0010"
branch_labels = None
depends_on = None

SINGLE = ("1",)
DUPLEX = ("A", "B")


def numbered(count: int) -> tuple[str, ...]:
    return tuple(str(position) for position in range(1, count + 1))


# The UUID literals are the permanent identities. Sources and label conventions are
# recorded in docs/r02/port-type-presets.md. This snapshot belongs to this revision.
PRESETS = (
    # Классические и исторические медные
    ("f99f45aa-6ebe-47cd-9721-0179348ecc35", "RJ45", "COPPER", "#426E99", SINGLE,
     "Модульное окончание 8P8C для одного Ethernet-линка."),
    ("d11a7905-846b-4770-a2fe-42f72677a905", "BNC 50 Ω", "COPPER", "#426E99", SINGLE,
     "Коаксиальное окончание тонкого Ethernet 10BASE2."),
    ("ae2f8178-8dc0-431b-ad19-82b5eb4b1f90", "N 50 Ω", "COPPER", "#426E99", SINGLE,
     "Резьбовое коаксиальное окончание магистрали 10BASE5."),
    ("603a5bf1-61ce-466f-aa1c-7f178a8e0bfb", "AUI DA-15", "COPPER", "#426E99", SINGLE,
     "Исторический 15-позиционный интерфейс Ethernet между узлом и внешним MAU."),
    ("44690872-9350-4eda-84e1-28eb55c53379", "DE-9 Token Ring", "COPPER", "#426E99", SINGLE,
     "Окончание экранированной линии Token Ring от станции к MAU."),
    ("fe98ee15-c41d-4f53-857a-4c337423acf8", "RJ-48C", "COPPER", "#426E99", SINGLE,
     "Модульное окончание одной симметричной линии T1/E1."),
    ("48331133-ecad-4b22-8f99-aa095c280660", "BNC 75 Ω", "COPPER", "#426E99", SINGLE,
     "Коаксиальное окончание одного направления цифровой линии G.703 или DS3."),
    ("7090e284-d16f-4f09-ba4e-a6c5a4d3c22b", "SMB 75 Ω", "COPPER", "#426E99", SINGLE,
     "Миниатюрное коаксиальное окончание линии DS3 на оборудовании доступа."),
    ("2c899280-fc79-4f22-9319-42d9f3716f0b", "F 75 Ω", "COPPER", "#426E99", SINGLE,
     "Резьбовое коаксиальное окончание кабельной сети DOCSIS."),
    # Промышленная медь
    ("5c34dd5a-7f26-4835-9c87-a250c999057a", "M8 D-coded Ethernet", "COPPER", "#237A3B", SINGLE,
     "Компактное круглое четырёхконтактное окончание двухпарного Ethernet."),
    ("f835883a-84ec-40b0-bbeb-9e99d748cd61", "M12 D-coded Ethernet", "COPPER", "#237A3B", SINGLE,
     "Промышленное круглое окончание двухпарного Ethernet."),
    ("d6d0a54b-335b-4417-8e9f-02acca0e0c23", "M12 X-coded Ethernet", "COPPER", "#237A3B", SINGLE,
     "Круглое четырёхпарное окончание Ethernet с раздельными секторами."),
    ("4b032794-d86b-47f5-a7d0-ff53937008b1", "M12 Y-coded Ethernet", "COPPER", "#237A3B", SINGLE,
     "Гибридное круглое окончание двухпарного Ethernet с отдельными контактами питания."),
    ("eef0ca53-3767-4061-be30-7ff5e9e0511c", "ix Industrial Type A", "COPPER", "#237A3B", SINGLE,
     "Миниатюрное промышленное окончание Ethernet с ключом A."),
    ("f6698bb5-74d7-4a2c-bde6-5d587b6cde43", "Mini I/O Type I", "COPPER", "#237A3B", SINGLE,
     "Компактное промышленное окончание Ethernet с ключом I."),
    ("1106585c-f1aa-4596-9476-6efdafee33ec", "Mini I/O Type II", "COPPER", "#237A3B", SINGLE,
     "Компактное промышленное окончание Ethernet с отличающимся ключом II."),
    ("0a2043db-d4ae-401a-9ece-b6770bf92c91", "DE-9 PROFIBUS", "COPPER", "#237A3B", SINGLE,
     "Девятипозиционное окончание одной шины PROFIBUS RS-485."),
    ("984ae5a4-6e64-4893-841a-eb4b08371584", "M12 B-coded PROFIBUS", "COPPER", "#237A3B", SINGLE,
     "Круглое пятипозиционное окончание PROFIBUS RS-485 с ключом B."),
    ("61a21fc2-6ea1-42a6-a69e-5c1438fcd94c", "M12 A-coded CAN", "COPPER", "#237A3B", SINGLE,
     "Круглое пятипозиционное окончание шины CANopen или DeviceNet."),
    # Single Pair Ethernet
    ("c828b7ce-fcee-4276-a046-905bdc8ce0d1", "SPE IEC 63171-1", "COPPER", "#007A78", SINGLE,
     "Однопарное медное окончание с защёлкой LC-style для структурированной проводки."),
    ("bfc5bfea-afbe-4587-9f5f-312de6dd607e", "SPE IEC 63171-2", "COPPER", "#007A78", SINGLE,
     "Прямоугольное двухконтактное окончание MSP для одной пары Ethernet."),
    ("fb515da5-2238-4821-b2db-eb303c86c189", "SPE IEC 63171-4", "COPPER", "#007A78", SINGLE,
     "Квадратное окончание BKS для одной пары Ethernet."),
    ("aba25f37-c771-4990-aa36-da9794669c60", "SPE M8 IEC 63171-5", "COPPER", "#007A78", SINGLE,
     "Круглое окончание M8 с одной парой SPE и лицевой частью семейства MSP."),
    ("9dc76ec2-afce-46c5-8250-3221f81b45ab", "SPE M12 IEC 63171-5", "COPPER", "#007A78", SINGLE,
     "Круглое окончание M12 с одной парой SPE и лицевой частью семейства MSP."),
    ("5547f437-1924-4286-b1cd-ff3ebd34c11a", "SPE IEC 63171-6", "COPPER", "#007A78", SINGLE,
     "Промышленное двухконтактное окончание T1 Industrial для одной пары Ethernet."),
    ("f17998b0-b5fa-425a-ac74-3c9db3fd5221", "SPE M12 Hybrid IEC 63171-7 coding 2", "COPPER", "#007A78", SINGLE,
     "Гибридное окончание M12 с одним каналом SPE и отдельными контактами питания."),
    # Одноволоконные оптические
    ("32a44417-efee-4847-8da4-4734d801ebb3", "LC Simplex", "FIBER", "#7651A9", SINGLE,
     "Компактное одноволоконное окончание LC с защёлкой."),
    ("431f31e6-af18-4237-beb4-61bc1c6a8e1f", "SC Simplex", "FIBER", "#7651A9", SINGLE,
     "Одноволоконное окончание SC с прямым соединением push-pull."),
    ("b4475ca6-6e70-4ae4-b9a3-d0b580f3058e", "FC", "FIBER", "#7651A9", SINGLE,
     "Одноволоконное резьбовое окончание с направляющим ключом."),
    ("5cd69f89-2d31-4336-ac21-39263c1e1aca", "ST", "FIBER", "#7651A9", SINGLE,
     "Одноволоконное байонетное окончание ST, также BFOC/2.5."),
    ("397d6275-2bbe-416f-a3a7-b14f99932590", "MU Simplex", "FIBER", "#7651A9", SINGLE,
     "Миниатюрное одноволоконное окончание семейства MU."),
    ("12fd64d4-e876-41fe-8e09-97ccdc7bbc9c", "E-2000 Simplex", "FIBER", "#7651A9", SINGLE,
     "Одноволоконное окончание LSH с защитной шторкой."),
    ("aa67636b-50b7-4f2f-b755-244629b02d91", "F-3000 Simplex", "FIBER", "#7651A9", SINGLE,
     "Компактное одноволоконное окончание с защитной шторкой семейства IEC 61754-28."),
    ("3b20a897-8c5e-4267-ac72-f950e6ce9f6e", "DIN LSA", "FIBER", "#7651A9", SINGLE,
     "Историческое одноволоконное резьбовое окончание DIN."),
    ("2b44096b-f320-4f61-a0d0-5fcf047422b2", "F-SMA 905", "FIBER", "#7651A9", SINGLE,
     "Одноволоконное резьбовое окончание для промышленной оптики."),
    ("d8588740-233f-4eae-8d39-5f1fd2eb3e09", "D4", "FIBER", "#7651A9", SINGLE,
     "Историческое одноволоконное резьбовое окончание NEC для телекоммуникационных линий."),
    ("5af7d2b6-2d08-4976-b73b-4c35abcf5d22", "Biconic", "FIBER", "#7651A9", SINGLE,
     "Раннее одноволоконное окончание с коническим наконечником AT&T."),
    ("1e2a9868-be0c-416c-b45e-b5518054aba2", "LX-5 Simplex", "FIBER", "#7651A9", SINGLE,
     "Компактное одноволоконное окончание с защитной шторкой."),
    ("836fb9fe-9c61-45cb-8e61-85928d2d15a1", "DMI", "FIBER", "#7651A9", SINGLE,
     "Компактное одноволоконное окончание со скобой для встраиваемых систем."),
    # Двухволоконные оптические
    ("936ba05b-57e6-46a0-9463-59aa6fda5c46", "LC Duplex", "FIBER", "#A34875", DUPLEX,
     "Два упорядоченных волокна LC в дуплексном исполнении."),
    ("b6656898-4180-496d-a816-dd3b890a1c7d", "SC Duplex", "FIBER", "#A34875", DUPLEX,
     "Два упорядоченных волокна SC в дуплексном исполнении."),
    ("ff5abda0-0b59-46bb-950f-ffa67a7d0e00", "MU Duplex", "FIBER", "#A34875", DUPLEX,
     "Двухволоконное окончание семейства MU."),
    ("53b8bf71-df66-4832-b4c3-475a34c91919", "E-2000 Duplex", "FIBER", "#A34875", DUPLEX,
     "Дуплексное исполнение семейства LSH с двумя волокнами."),
    ("871ebb95-f08a-47f0-930f-ba1907e0efe0", "F-3000 Duplex", "FIBER", "#A34875", DUPLEX,
     "Дуплексное компактное исполнение F-3000 с двумя волокнами."),
    ("36d66a8e-1081-4dd1-9492-c33a251ee627", "SC-RJ", "FIBER", "#A34875", DUPLEX,
     "Компактное промышленное двухволоконное окончание IEC 61754-24."),
    ("923f1af0-0883-46d9-9fd0-ccb0985f8dd2", "MT-RJ", "FIBER", "#A34875", DUPLEX,
     "Два волокна в общей ферруле с направляющими штифтами."),
    ("327497f5-d911-4590-ad86-d977a869f97b", "MIC FDDI", "FIBER", "#A34875", DUPLEX,
     "Историческое двухволоконное окончание FDDI с неподвижным кожухом."),
    ("8a10d00d-a600-483a-b815-36e937fa187f", "ESCON", "FIBER", "#A34875", DUPLEX,
     "Двухволоконное окончание IBM с подвижной защитой феррул."),
    ("896b77fb-d97f-40c5-85d3-4cda2d8ba004", "VF-45", "FIBER", "#A34875", DUPLEX,
     "Историческое двухволоконное окончание Volition с V-образными направляющими."),
    ("90c5b987-98a4-426e-bd03-0baff063f3ff", "Opti-Jack", "FIBER", "#A34875", DUPLEX,
     "Историческое двухволоконное окончание с двумя феррулами в одном корпусе."),
    ("fb0fef9a-ff01-4445-93ce-ebf3b4879aa4", "opticalCON DUO", "FIBER", "#A34875", DUPLEX,
     "Два волокна в защищённом круглом корпусе с оптическим интерфейсом LC."),
    # Компактные оптические VSFF
    ("35641d1e-4f5e-4758-831a-f5438e7bb3f7", "CS Duplex", "FIBER", "#007A78", DUPLEX,
     "Двухволоконное окончание VSFF с расположенными рядом феррулами."),
    ("7e73c684-7879-480a-89ae-5f91f35bf98f", "SN Duplex", "FIBER", "#007A78", DUPLEX,
     "Двухволоконное узкое окончание VSFF с расположенными одна над другой феррулами."),
    ("1b7357e1-e45a-4dd7-8571-f94bd3062b58", "MDC Duplex", "FIBER", "#007A78", DUPLEX,
     "Двухволоконное окончание Mini-Duplex семейства VSFF."),
    # Многоволоконные оптические
    ("e60b6cf1-118f-410c-8e5f-3fdacaaff4a2", "MT 12", "FIBER", "#B44719", numbered(12),
     "Двенадцативолоконное ленточное окончание MT с отдельной скобой, без корпуса MPO."),
    ("594a58b8-d496-4ad7-a237-a666e2368562", "MPO 4", "FIBER", "#B44719", numbered(4),
     "Однорядное историческое исполнение MPO с четырьмя волокнами."),
    ("498050b5-00fd-45fb-a3fc-72add2d5b1c8", "MPO 8 (1×8)", "FIBER", "#B44719", numbered(8),
     "Однорядное MPO с восемью волокнами в сплошном ряду."),
    ("4ba68185-79a1-4144-a15f-a6658afd4380", "MPO 8 (4+4)", "FIBER", "#B44719", ("1", "2", "3", "4", "9", "10", "11", "12"),
     "Восемь волокон в крайних позициях 12-позиционной феррулы, середина свободна."),
    ("756a76fc-2766-4be7-baa6-2b59da261111", "MPO 12", "FIBER", "#B44719", numbered(12),
     "Двенадцать волокон в одном ряду MPO."),
    ("528a73c0-2e24-4ee2-829c-22caa9664ed1", "MPO 16", "FIBER", "#B44719", numbered(16),
     "Один ряд из шестнадцати волокон и смещённый ключ MPO-16."),
    ("470b65eb-9ca4-4725-9df1-2a271583f29b", "MPO 24", "FIBER", "#B44719", numbered(24),
     "Два ряда по двенадцать волокон в MPO."),
    ("f52c12c5-33e4-4218-91df-aa062fa96d05", "MPO 32", "FIBER", "#B44719", numbered(32),
     "Два ряда по шестнадцать волокон в MPO со смещённым ключом."),
    ("6161ab12-9eb5-4f8d-b86a-979da31f7b5e", "MPO 48", "FIBER", "#B44719", numbered(48),
     "Четыре ряда по двенадцать волокон в MPO."),
    ("e4e37918-182f-4af5-a64b-47ebd4ecb0fb", "MPO 72", "FIBER", "#B44719", numbered(72),
     "Шесть рядов по двенадцать волокон в MPO."),
    ("6d10d75f-0924-4d82-bd59-d384c7cbbfc7", "SN-MT 8", "FIBER", "#B44719", numbered(8),
     "Восьмиволоконное исполнение SN-MT в корпусе VSFF."),
    ("9bb14925-6d95-413b-936f-9edc7bfbf61c", "SN-MT 12", "FIBER", "#B44719", numbered(12),
     "SN-MT с одним рядом из 12 волокон с шагом 250 мкм."),
    ("29f44568-9a45-433e-b2ae-5eb8a538f5c0", "SN-MT 16", "FIBER", "#B44719", numbered(16),
     "Однорядное шестнадцативолоконное окончание SN-MT."),
    ("36152f9e-7740-408a-9c03-b1b4068004fe", "SN-MT 24", "FIBER", "#B44719", numbered(24),
     "SN-MT с двумя рядами по 12 волокон с шагом 250 мкм."),
    ("a1408657-d7ed-4d94-945e-29365de86eb4", "MMC 12", "FIBER", "#B44719", numbered(12),
     "Компактное окончание MMC с одним рядом из двенадцати волокон."),
    ("0209b022-7de8-48d3-a627-353e63256df1", "MMC 16", "FIBER", "#B44719", numbered(16),
     "Компактное окончание MMC с одним рядом из шестнадцати волокон."),
    ("4b8e155a-428b-4cdd-a3a2-879b644069ec", "MMC 24", "FIBER", "#B44719", numbered(24),
     "Компактное окончание MMC с двумя рядами по двенадцать волокон."),
    ("37dffeb6-febe-4bc8-a389-16ab9ada1f9d", "MXC 32", "FIBER", "#B44719", numbered(32),
     "Многоволоконное окончание с расширенным лучом и двумя рядами по 16 волокон."),
    ("5701ec5e-20b6-4678-ba79-f819b1504654", "HE-2000 4", "FIBER", "#B44719", numbered(4),
     "Защищённое окончание с четырьмя оптическими каналами в модульной вставке DM4."),
    ("8c938d6e-cbc0-431a-9f34-b9b4eac22589", "M17 MPO 4", "FIBER", "#B44719", numbered(4),
     "Резьбовое промышленное окончание M17 MPO на четыре волокна."),
    ("5824ab20-ae51-4f8c-97d1-942b3209463a", "M17 MPO 12", "FIBER", "#B44719", numbered(12),
     "Резьбовое промышленное окончание M17 MPO на двенадцать волокон."),
    ("b5cb694f-cc59-49b5-bbd1-db6a639bdd59", "M17 MPO 24", "FIBER", "#B44719", numbered(24),
     "Резьбовое промышленное окончание M17 MPO на двадцать четыре волокна."),
    ("33340826-008c-4253-8c0e-e6911d7547ea", "opticalCON QUAD", "FIBER", "#B44719", numbered(4),
     "Четыре волокна в защищённом круглом корпусе с двумя дуплексными вставками."),
)


def upgrade() -> None:
    port_types = sa.table(
        "port_types",
        sa.column("id", sa.Uuid()),
        sa.column("name", sa.String()),
        sa.column("description", sa.Text()),
        sa.column("color", sa.String()),
        sa.column("medium", sa.String()),
        sa.column("members", postgresql.ARRAY(sa.String())),
        sa.column("active", sa.Boolean()),
        sa.column("revision", sa.Uuid()),
    )
    op.bulk_insert(port_types, [
        dict(id=UUID(identifier), name=name, medium=medium, color=color, members=list(members),
             description=description, active=True, revision=uuid4())
        for identifier, name, medium, color, members, description in PRESETS
    ])
    op.execute(f"""
        INSERT INTO security_audit (id, at, kind, library_change)
        VALUES (gen_random_uuid(), now(), 'library_seeded',
                jsonb_build_object('scope', 'library', 'migration', 'g2_0011', 'count', {len(PRESETS)}))
    """)


def downgrade() -> None:
    raise RuntimeError("g2_0011 loads editable library data. Use forward migrations.")
