"""Create and seed mount families and form factors."""

from decimal import Decimal
from uuid import UUID, uuid4

import sqlalchemy as sa
from alembic import op

revision = "g2_0013"
down_revision = "g2_0012"
branch_labels = None
depends_on = None

# Permanent identities and nominal millimetres. See docs/r02/form-factor-presets.md.
PRESETS = (
    ("93f7ae07-13f5-4d70-8966-8c74371b9a39", "19″ IEC 60297 / EIA",
     "Номинальный интерфейс 482,6 мм и шаг 1U = 44,45 мм.", (
        ("cf6bbce6-f9c9-4eaf-8950-2dee00913c7c", "19″ 1U", "482.6", "44.45"),
        ("e058c987-d418-411b-8dfe-e8266b747769", "19″ 2U", "482.6", "88.9"),
        ("f9ba3a2c-cf80-478f-837f-f52b3f5d7168", "19″ 3U", "482.6", "133.35"),
        ("456f3ca5-01d1-426a-8c78-80fe2ef7c9b1", "19″ 4U", "482.6", "177.8"),
        ("e515a088-a5fb-4c2b-82e3-9fad399720cc", "19″ 5U", "482.6", "222.25"),
        ("853f7013-66fc-4363-8fb2-c79388fa2da7", "19″ 6U", "482.6", "266.7"),
        ("734c932f-d9a7-4f1d-81bc-1eca63df331a", "19″ 7U", "482.6", "311.15"),
        ("3a697551-49e1-4907-8fbd-abb011f2f60f", "19″ 8U", "482.6", "355.6"),
        ("6eb8e81e-1c30-4677-8b59-d759b3c93ab5", "19″ 9U", "482.6", "400.05"),
        ("e04e2384-9af8-47dd-8dd8-c12614e4c533", "19″ 10U", "482.6", "444.5"),
        ("795d6bed-657c-4d1a-8771-d3d5e179649e", "19″ 12U", "482.6", "533.4"),
        ("a654ba2c-7b6b-4ea6-899b-c2f91345e1d2", "19″ 14U", "482.6", "622.3"),
    )),
    ("e8f4ef07-7e01-4280-88da-71b9a872b0de", "23″ ANSI/EIA Telecom",
     "Телекоммуникационный интерфейс 584,2 мм с шагом 1U = 44,45 мм.", (
        ("88919126-344d-48cb-8a26-484b1afe8855", "23″ 1U", "584.2", "44.45"),
        ("b4e42c2a-a53d-4cb7-8145-3b6f4b6a099d", "23″ 2U", "584.2", "88.9"),
        ("97578dd6-c8d6-4782-88f5-7455172bf0a6", "23″ 3U", "584.2", "133.35"),
        ("8d51714b-f0a5-49ff-8076-1a666117a4f1", "23″ 4U", "584.2", "177.8"),
        ("185d2b3b-6aae-4c76-86dd-f319c1da5686", "23″ 5U", "584.2", "222.25"),
        ("c1b9e046-7cb2-4f61-8366-b5938429209b", "23″ 6U", "584.2", "266.7"),
        ("c82b22e0-b71e-40ca-85ea-3aeee66607d1", "23″ 7U", "584.2", "311.15"),
        ("50b2c0a1-7599-4cb5-87ad-f8612926a303", "23″ 8U", "584.2", "355.6"),
        ("ee669ffc-4408-48c4-8218-1c939d8f7ecb", "23″ 9U", "584.2", "400.05"),
        ("d0c58292-dec5-4b3a-84bc-b6669b7aeb07", "23″ 10U", "584.2", "444.5"),
        ("cfe0d6ad-a586-4a42-8ebb-10c5fc3e4696", "23″ 12U", "584.2", "533.4"),
    )),
    ("cc2ad05c-2620-4aee-86d9-9b891d2569c4", "10″ SOHO",
     "Компактный интерфейс 254 мм, номенклатура DIGITUS. Шаг 1U = 44,45 мм.", (
        ("f289e340-bf5f-40d4-8cb8-edad7f73491f", "10″ 0.5U", "254", "22.225"),
        ("60479ab6-370a-4718-8c7a-0a48f8567714", "10″ 1U", "254", "44.45"),
    )),
    ("603aa304-a48c-43cb-8717-013b990b2e2b", "ETSI EN 300 119",
     "Координационная ширина по фланцам 535 мм, вертикальный шаг 25 мм.", (
        ("7b51cf4c-551a-4640-8e86-e28e77e07083", "ETSI 535 1 × 25 мм", "535", "25"),
        ("66cdaa79-6f66-4da8-844a-c1916aeee99a", "ETSI 535 2 × 25 мм", "535", "50"),
        ("3ff67d08-ccfb-4d0b-8262-42c39c4c7d9c", "ETSI 535 3 × 25 мм", "535", "75"),
        ("22f4924d-3546-4904-8b63-7adff8960d1a", "ETSI 535 4 × 25 мм", "535", "100"),
        ("92b2a54f-bc84-4982-8c65-4c1e4029fb51", "ETSI 535 5 × 25 мм", "535", "125"),
        ("d8e3af99-59a3-4850-86e1-9e1fb7ace017", "ETSI 535 6 × 25 мм", "535", "150"),
        ("a948b5d0-91f6-4a76-8d55-1e44e417f213", "ETSI 535 8 × 25 мм", "535", "200"),
        ("9689ce1a-16d3-4cab-8ef1-847df03e76dc", "ETSI 535 10 × 25 мм", "535", "250"),
        ("abca393b-b7fd-425c-89a2-72da161b87be", "ETSI 535 12 × 25 мм", "535", "300"),
        ("b5018c03-ec8a-4bec-8619-d62fb33c3c96", "ETSI 535 16 × 25 мм", "535", "400"),
        ("77d91a3c-0855-4f44-84e5-5e6d2bfbab01", "ETSI 535 18 × 25 мм", "535", "450"),
        ("99cc4edd-ec9d-425e-86a3-201a0d7148be", "ETSI 535 20 × 25 мм", "535", "500"),
    )),
    ("2f8a3658-bfaa-4a91-81e4-8f98b8942dfa", "OCP Open Rack V3",
     "Номинальная ширина 21 дюйм и вертикальный шаг OpenU = 48 мм.", (
        ("4781d981-9548-4722-8281-f3dbd7dd2390", "ORv3 21″ 1 OU", "533.4", "48"),
        ("13d8e5c4-6c36-437b-816e-2385ccc624c8", "ORv3 21″ 2 OU", "533.4", "96"),
        ("eaa26023-2b60-4784-8fba-86d5248fa3fd", "ORv3 21″ 3 OU", "533.4", "144"),
        ("234f6fcd-b41a-4e60-8bb5-626301abb2a1", "ORv3 21″ 4 OU", "533.4", "192"),
        ("6a238733-521e-47cb-8b12-928c4df91f77", "ORv3 21″ 5 OU", "533.4", "240"),
        ("2ff4721b-01f8-4f1c-8828-18742e2d565e", "ORv3 21″ 6 OU", "533.4", "288"),
        ("2ed61e41-0674-463e-8148-5a59366853f2", "ORv3 21″ 7 OU", "533.4", "336"),
        ("47bbeb97-8d88-4cbf-8014-109f37c95d55", "ORv3 21″ 8 OU", "533.4", "384"),
        ("dff3762c-321d-4b89-8c2a-a4a1263d6d6b", "ORv3 21″ 9 OU", "533.4", "432"),
        ("6c9c8394-9f01-4490-8e4f-a28eac8a18f6", "ORv3 21″ 10 OU", "533.4", "480"),
    )),
    ("69799bf3-2e82-44b1-876e-e8a23501f69c", "IEC 60917 · 25 mm",
     "Метрический интерфейс подрамников с шагом 25 мм и двумя вариантами ширины по фланцам.", (
        ("d07ac9d0-576a-4ef1-8f7b-389b2dc06354", "IEC 60917 483 6 SU", "483", "150"),
        ("341c1d72-0101-4148-8be2-e885ce3a2fb3", "IEC 60917 483 12 SU", "483", "300"),
        ("e8f668d5-1b54-406c-825b-b3fe3e048941", "IEC 60917 483 18 SU", "483", "450"),
        ("9761eb1f-7f3a-4feb-85b3-0c01869e4d59", "IEC 60917 533 6 SU", "533", "150"),
        ("3927c6c9-8aca-49dd-89ef-25843b8ceb67", "IEC 60917 533 12 SU", "533", "300"),
        ("75389e2a-db5a-435b-8e67-3350ffd92a09", "IEC 60917 533 18 SU", "533", "450"),
    )),
)


def named_fields():
    return (
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("name", sa.String(255), nullable=False),
        sa.Column("description", sa.Text()),
        sa.Column("active", sa.Boolean(), nullable=False),
        sa.Column("revision", sa.Uuid(), nullable=False),
    )


def upgrade() -> None:
    families = op.create_table("mount_families", *named_fields())
    factors = op.create_table(
        "form_factors",
        *named_fields(),
        sa.Column("mount_family_id", sa.Uuid(), sa.ForeignKey(
            "mount_families.id", ondelete="RESTRICT", name="fk_form_factor_mount_family",
        )),
        sa.Column("width_mm", sa.Numeric(), nullable=False),
        sa.Column("height_mm", sa.Numeric(), nullable=False),
        sa.CheckConstraint("width_mm BETWEEN 0.001 AND 999999999.999 AND width_mm = trunc(width_mm, 3)",
                           name="ck_form_factor_width_mm"),
        sa.CheckConstraint("height_mm BETWEEN 0.001 AND 999999999.999 AND height_mm = trunc(height_mm, 3)",
                           name="ck_form_factor_height_mm"),
    )
    for kind, table in (("mount_family", families), ("form_factor", factors)):
        op.create_index(f"ix_{kind}_name", table.name, ["name", "id"])
        op.create_index(f"ix_{kind}_state_name", table.name, ["active", "name", "id"])
    op.create_index("ix_form_factor_family", factors.name, ["mount_family_id"])
    op.bulk_insert(families, [
        {"id": UUID(identity), "name": name, "description": description, "active": True, "revision": uuid4()}
        for identity, name, description, _ in PRESETS
    ])
    op.bulk_insert(factors, [
        {"id": UUID(identity), "name": name, "description": None, "mount_family_id": UUID(family_id),
         "width_mm": Decimal(width), "height_mm": Decimal(height), "active": True, "revision": uuid4()}
        for family_id, _, _, forms in PRESETS for identity, name, width, height in forms
    ])


def downgrade() -> None:
    raise RuntimeError("g2_0013 contains persistent library data. Use forward migrations.")
