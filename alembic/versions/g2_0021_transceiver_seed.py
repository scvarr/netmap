"""Publish the initial shared transceiver library once."""

import sqlalchemy as sa
from alembic import op

revision = "g2_0021"
down_revision = "g2_0020"
branch_labels = None
depends_on = None

# Physical identities from g2_0011 and g2_0012, independent of display names.
SFP = "20f48e32-028e-4460-8e2f-0f40067ee249"
QSFP = "c7af4de5-c4f2-44de-95e6-8373d2544c4c"
RJ45 = ("f99f45aa-6ebe-47cd-9721-0179348ecc35", "RJ45", "COPPER", ["1"])
LC = ("936ba05b-57e6-46a0-9463-59aa6fda5c46", "LC Duplex", "FIBER", ["A", "B"])
MPO = ("4ba68185-79a1-4144-a15f-a6658afd4380", "MPO 8 (4+4)", "FIBER", ["1", "2", "3", "4", "9", "10", "11", "12"])

DLINK = "D-Link"
HUAWEI = "Huawei"
LENOVO = "Lenovo"
CISCO = "Cisco"
MANUFACTURERS = {
    DLINK: "f7316a8b-5587-4581-8c37-41ef3d401b08",
    HUAWEI: "095df379-ee06-4caf-9ea1-a7ca8aa21653",
    LENOVO: "37516cd2-931d-41ed-9716-3e90d954507c",
    CISCO: "ec18b65c-3a65-4622-8699-0739e3b276d1",
}

# Permanent identity suffix, manufacturer, model, construction label, mount,
# termination, fiber, Mb/s, m, nominal TX/RX nm, conditions. See the seed register.
PRODUCTS = (
    ("001", DLINK, "DGS-712", "SFP 1000BASE-T", SFP, RJ45, None, 1000, 100, None, None, "Cat 5/5e/6"),
    ("002", DLINK, "DEM-311GT", "SFP 1000BASE-SX", SFP, LC, "MM", 1000, 550, 850, None, "50/125 µm"),
    ("003", DLINK, "DEM-310GT", "SFP 1000BASE-LX", SFP, LC, "SM", 1000, 10000, 1310, None, "9/125 µm"),
    ("004", DLINK, "DEM-410T", "SFP+ 10GBASE-T", SFP, RJ45, None, 10000, 30, None, None, "Cat 6A"),
    ("005", DLINK, "DEM-431XT", "SFP+ 10GBASE-SR", SFP, LC, "MM", 10000, 300, 850, None, "OM3"),
    ("006", DLINK, "DEM-432XT", "SFP+ 10GBASE-LR", SFP, LC, "SM", 10000, 10000, 1310, None, "9/125 µm"),
    ("007", DLINK, "DEM-S2801SR", "SFP28 25GBASE-SR", SFP, LC, "MM", 25000, 100, 850, None, "OM4"),
    ("008", HUAWEI, "02313URD", "eSFP 1000BASE-SX", SFP, LC, "MM", 1000, 550, 850, None,
     "eSFP-GE-SX-MM850 · OM2"),
    ("009", HUAWEI, "02313URF", "eSFP 1000BASE-LX10", SFP, LC, "SM", 1000, 10000, 1310, None,
     "SFP-GE-LX-SM1310"),
    ("010", HUAWEI, "02311SKW", "SFP+ 10GBASE-SR", SFP, LC, "MM", 10000, 300, 850, None, "SFP-10G-SR · OM3"),
    ("011", HUAWEI, "02310QDJ", "SFP+ 10GBASE-LR", SFP, LC, "SM", 10000, 10000, 1310, None, "SFP-10G-LR"),
    ("012", LENOVO, "00FE333", "SFP 1000BASE-T", SFP, RJ45, None, 1000, 100, None, None, "Cat 5/5e/6"),
    ("013", LENOVO, "81Y1622", "SFP 1000BASE-SX", SFP, LC, "MM", 1000, 550, 850, None, "50/125 µm"),
    ("014", LENOVO, "90Y9424", "SFP 1000BASE-LX", SFP, LC, "SM", 1000, 10000, 1310, None, None),
    ("015", LENOVO, "7G17A03130", "SFP+ 10GBASE-T", SFP, RJ45, None, 10000, 30, None, None, "Cat 6A/7"),
    ("016", LENOVO, "46C3447", "SFP+ 10GBASE-SR", SFP, LC, "MM", 10000, 400, 850, None, "OM4"),
    ("017", LENOVO, "90Y9412", "SFP+ 10GBASE-LR", SFP, LC, "SM", 10000, 10000, 1310, None, None),
    ("018", CISCO, "SFP-10G-ER", "SFP+ 10GBASE-ER", SFP, LC, "SM", 10000, 40000, 1550, 1550, "G.652"),
    ("019", CISCO, "QSFP-40G-SR4-S", "QSFP+ 40GBASE-SR4", QSFP, MPO, "MM", 40000, 150, 850, 850, "OM4/OM5"),
    ("020", CISCO, "QSFP-100G-LR-S", "QSFP28 100GBASE-LR1", QSFP, LC, "SM", 100000, 10000, 1310, 1310, "G.652"),
)

INSERT_MANUFACTURER = sa.text("""
    INSERT INTO manufacturers (id, name, active, revision)
    VALUES (:id, :name, true, gen_random_uuid())
    ON CONFLICT (id) DO NOTHING
    RETURNING id
""")
INSERT_TEMPLATE = sa.text("""
    INSERT INTO transceiver_templates (id, name, model, description, metadata_revision, manufacturer_id)
    SELECT :template_id, :name, :model, :description, gen_random_uuid(), :manufacturer_id
    WHERE NOT EXISTS (SELECT 1 FROM transceiver_template_identities WHERE id = :template_id)
      AND NOT EXISTS (SELECT 1 FROM transceiver_revisions WHERE id = :revision_id)
    RETURNING id
""")
INSERT_CANDIDATE = sa.text("""
    INSERT INTO transceiver_drafts (
        id, template_id, generation, module_port_type_id, port_type_id, port_structure_id, endpoint_id,
        fiber_type, speed_mbps, reach_m, tx_wavelength_nm, rx_wavelength_nm, notes
    )
    VALUES (
        gen_random_uuid(), :template_id, 1, :mount, :port_type, :structure, :endpoint,
        :fiber, :speed, :reach, :tx, :rx, :notes
    )
""")
CHECK_CANDIDATE = sa.text("""
    UPDATE transceiver_drafts SET check_id = gen_random_uuid() WHERE template_id = :template_id
""")
PUBLISH_CANDIDATE = sa.text("""
    INSERT INTO transceiver_revisions (
        id, template_id, number, module_port_type_id, port_type_id, port_structure_id, endpoint_id,
        fiber_type, speed_mbps, reach_m, tx_wavelength_nm, rx_wavelength_nm, notes
    )
    SELECT :revision_id, template_id, 1, module_port_type_id, port_type_id, port_structure_id, endpoint_id,
           fiber_type, speed_mbps, reach_m, tx_wavelength_nm, rx_wavelength_nm, notes
    FROM transceiver_drafts WHERE template_id = :template_id
""")


def upgrade() -> None:
    db = op.get_bind()
    # Serialize new template identities with the reservation trigger during seeding.
    db.execute(sa.text("LOCK TABLE transceiver_templates IN SHARE ROW EXCLUSIVE MODE"))
    manufacturers = {
        name: db.execute(INSERT_MANUFACTURER, {"id": identifier, "name": name}).scalar_one_or_none()
        for name, identifier in MANUFACTURERS.items()
    }

    for suffix, brand, model, label, mount, port, fiber, speed, reach, tx, rx, notes in PRODUCTS:
        manufacturer_id = manufacturers[brand]
        if manufacturer_id is None:
            continue
        port_id, connector, medium, members = port
        # A mount has identity and active state, with no mutable structural fields.
        # Hold both definitions through publication, and use the exact current structure key.
        structure = db.execute(sa.text("""
            SELECT p.structure_id
            FROM port_types p CROSS JOIN module_port_types m
            WHERE p.id = :port AND m.id = :mount AND p.active AND m.active
              AND p.medium = :medium AND p.members = CAST(:members AS varchar[])
            FOR SHARE OF p, m
        """), {"port": port_id, "mount": mount, "medium": medium, "members": members}).scalar_one_or_none()
        if structure is None:
            continue

        description = f"{label} · {connector}"
        if fiber is not None:
            description += f" · {fiber}"
        params = {
            "template_id": "2943b0ac-0c55-48a4-a210-168df93af" + suffix,
            "revision_id": "c13821d3-83ae-404f-9122-a5861236a" + suffix,
            "endpoint": "6f3a5e54-d345-4c36-ab62-915ed30d5" + suffix,
            "manufacturer_id": manufacturer_id,
            "name": f"{brand} {model} {label}",
            "model": model,
            "description": description,
            "mount": mount, "port_type": port_id, "structure": structure, "fiber": fiber,
            "speed": speed, "reach": reach, "tx": tx, "rx": rx, "notes": notes,
        }
        if db.execute(INSERT_TEMPLATE, params).scalar_one_or_none() is None:
            continue
        db.execute(INSERT_CANDIDATE, params)
        db.execute(CHECK_CANDIDATE, params)
        db.execute(PUBLISH_CANDIDATE, params)
        db.execute(sa.text("DELETE FROM transceiver_drafts WHERE template_id = :template_id"), params)


def downgrade() -> None:
    raise RuntimeError("g2_0021 publishes transceiver history. Use forward migrations.")
