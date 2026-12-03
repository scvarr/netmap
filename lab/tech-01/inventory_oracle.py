"""Independent SQL oracle for the accepted LARGE fixture (built-in endpoints)."""
from collections import defaultdict

from sqlalchemy import text

from app.database import engine


def ref(kind, identifier):
    return {"ref_type": "CANONICAL_FACT", "entity_type": kind, "entity_id": str(identifier)}


def verify_large(data, fixture):
    counts = fixture["counts"]
    assert data["schema_version"] == "1.0" and not data["gaps"] and not data["warnings"]
    assert len(data["equipment"]) == counts["physical_objects"]
    assert len(data["cables"]) == counts["cables"]
    with engine.connect() as conn:
        memberships = defaultdict(list)
        for obj, identifier, name in conn.execute(text("""
            SELECT p.physical_object_id, m.id, m.name
            FROM map_placements p JOIN saved_maps m ON m.id = p.map_id
            ORDER BY p.physical_object_id, m.name, m.id
        """)):
            memberships[obj].append({"map_ref": {"entity_type": "SavedMap", "entity_id": str(identifier)}, "name": name})
        assert sum(map(len, memberships.values())) == counts["map_placements"]
        equipment = conn.execute(text("""
            WITH external_points AS (
                SELECT c.point_a_id AS id FROM connections c
                JOIN connection_points a ON a.id = c.point_a_id
                JOIN connection_points b ON b.id = c.point_b_id
                WHERE a.physical_object_id <> b.physical_object_id
                UNION
                SELECT c.point_b_id FROM connections c
                JOIN connection_points a ON a.id = c.point_a_id
                JOIN connection_points b ON b.id = c.point_b_id
                WHERE a.physical_object_id <> b.physical_object_id
            )
            SELECT o.id, alias.value, class.value, count(p.id), count(e.id), max(p.cardinality)
            FROM physical_objects o
            JOIN entity_metadata alias ON alias.physical_object_id = o.id AND alias.key = 'alias.display'
            JOIN entity_metadata class ON class.physical_object_id = o.id AND class.key = 'class'
            LEFT JOIN connection_points p ON p.physical_object_id = o.id
            LEFT JOIN external_points e ON e.id = p.id
            GROUP BY o.id, alias.value, class.value ORDER BY o.id
        """))
        for item, (identifier, label, cls, total, used, width) in zip(data["equipment"], equipment, strict=True):
            expected = {"physical_object_ref": ref("PhysicalObject", identifier), "label": label,
                        "class": cls, "map_memberships": memberships[identifier]}
            if width <= 1:
                expected["occupancy"] = {"total_ports": total, "connected_ports": used, "free_ports": total - used}
            assert item == expected, str(identifier)
        endpoints = conn.execute(text("""
            WITH names AS (
                SELECT p.id, p.physical_object_id AS owner, ma.value AS owner_label, d.display_name AS point_label
                FROM connection_points p
                JOIN built_in_endpoint_mappings m ON m.connection_point_id = p.id
                JOIN built_in_endpoint_definitions d ON d.id = m.definition_id
                JOIN entity_metadata ma ON ma.physical_object_id = p.physical_object_id AND ma.key = 'alias.display'
            )
            SELECT k.id, k.label, c.id, a.id, a.owner, a.owner_label, a.point_label,
                   b.id, b.owner, b.owner_label, b.point_label, cm.id
            FROM cables k JOIN connections c ON c.id = k.connection_id
            JOIN names a ON a.id = c.point_a_id JOIN names b ON b.id = c.point_b_id
            JOIN connection_members cm ON cm.connection_id = c.id
            ORDER BY k.id
        """))
        for item, row in zip(data["cables"], endpoints, strict=True):
            identifier, label, connection, *ends, member = row
            cable_ref, connection_ref = ref("Cable", identifier), ref("Connection", connection)
            evidence = [cable_ref, connection_ref, ref("ConnectionMember", member)]
            a, b = [
                {"remote_physical_object_ref": ref("PhysicalObject", owner),
                 "remote_physical_object_label": owner_label,
                 "remote_connection_point_ref": ref("ConnectionPoint", point),
                 "remote_connection_point_label": point_label, "evidence_refs": evidence}
                for point, owner, owner_label, point_label in sorted(
                    (ends[:4], ends[4:]), key=lambda end: (end[1], end[0]))
            ]
            assert item == {"cable_ref": cable_ref, "connection_ref": connection_ref, "label": label,
                            "resolution": "RESOLVED", "endpoint_a": a,
                            "endpoint_b": b, "gaps": [], "warnings": []}, str(identifier)
    return {"equipment_checked": counts["physical_objects"], "cables_checked": counts["cables"],
            "memberships_checked": counts["map_placements"]}
