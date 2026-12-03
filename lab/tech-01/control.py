"""Small corrective fixture and assertions against the real CURRENT HTTP API."""

import hashlib
import json
import sys
from pathlib import Path
from time import perf_counter

import httpx
from sqlalchemy import insert

from app import models as m
from app.database import SessionLocal, engine
from app.module_layout import initial_layout, nested_place
from perf.generate import reset, stable_id
from perf.safety import require_confirmed_perf_database


def key(*parts):
    return stable_id(42, "LAB-01 corrective", *parts)


def seed():
    digest = hashlib.sha256()
    with SessionLocal.begin() as session:
        reset(session)

        def add(model, identity, **fields):
            row = {"id": key(model.__name__, identity), **fields}
            digest.update(json.dumps([model.__tablename__, row], sort_keys=True, default=str).encode() + b"\n")
            session.execute(insert(model), [row])
            return row["id"]

        area = add(m.Location, "Area", name="Control area", type="area")
        # A–C are linked. D is wholly disconnected. The rest of the trace lies outside every map.
        racks = [add(m.Location, name, name=f"Control rack {name}", parent_location_id=area, type="rack")
                 for name in "ABCD"]
        hidden = add(m.Location, "Offmap", name="Control off-map", parent_location_id=area, type="area")
        port = add(m.PortType, "Fiber", name="Control SM", color="#355C8A", medium="FIBER",
                   members=["1"], is_active=True, compatibility_mode="SAME_TYPE")
        bay_type = add(m.ModuleBayType, "Board", name="Control board", is_active=True)
        socket_type = add(m.ModulePortType, "SFP", name="Control SFP", is_active=True)
        objects, points = [], []
        dense = None
        for size in (2, 48):
            template = add(m.BaseTemplate, size, name=f"Control panel {size}")
            revision = add(m.BaseTemplateRevision, size, template_id=template, version_number=1,
                           name=f"Control panel {size}", default_physical_object_class="patch_panel",
                           body_kind="RECTANGLE", width=580, height=180)
            panel = {"panel_key": "upper", "width": 580, "height": 180}
            add(m.PresentationPanel, size, base_revision_id=revision, panel_number=1, display_name="Upper",
                face="FRONT", x=0, y=0, **panel)
            slots = [add(m.BuiltInEndpointDefinition, (size, j), base_revision_id=revision, slot_key=f"p{j}",
                         display_name=f"P{j+1:02d}", kind="CONNECTION_POINT", cardinality=1, port_type_id=port,
                         panel_key="upper", position_x=.06 + (j % 12) * .058, position_y=.14 + (j // 12) * .22)
                     for j in range(size)]
            if size == 2:
                add(m.BaseInternalLink, "continuity", base_revision_id=revision, slot_a_id=slots[0], slot_b_id=slots[1])
            for index in ([0] if size == 48 else range(1, 18)):
                rack = racks[index] if index < 3 else racks[3] if index == 17 else hidden
                label = f"CTRL panel {index:02d}"
                obj = add(m.PhysicalObject, index, location_id=rack)
                config = add(m.ObjectConfiguration, index, physical_object_id=obj, base_revision_id=revision)
                add(m.EntityMetadata, index, physical_object_id=obj, key="alias.display", value=label)
                ports = []
                for j, slot in enumerate(slots):
                    point = add(m.ConnectionPoint, (index, j), physical_object_id=obj, cardinality=1)
                    add(m.BuiltInEndpointMapping, (index, j), configuration_id=config, definition_id=slot,
                        connection_point_id=point)
                    ports.append(point)
                objects.append((index, obj, label))
                points.append((index, ports))
                if size == 48:
                    dense = (obj, config, revision, panel)

        obj, config, revision, panel = dense
        bay = {"bay_key": "board", "panel_key": "upper", "kind": "PLACED", "x": .79, "y": .08,
               "width": .17, "height": .84}
        add(m.ModuleBay, "Board", base_revision_id=revision, display_name="Vertical board",
            mount_kind="MODULE_BAY", module_bay_type_id=bay_type, **bay)
        place = {"key": "sfp", "display_name": "SFP", "mount_kind": "MODULE_PORT", "module_port_type_id": str(socket_type),
                 "x": .5, "y": .5}
        board_geometry = {"width": 160, "height": 54, "fill_color": "#64748b", "endpoints": {}}
        optic_geometry = {"width": 40, "height": 20, "fill_color": "#64748b", "endpoints": {"optic": {"x": .5, "y": .5}}}
        board_template = add(m.ModuleTemplate, "Board", name="Control vertical board")
        board_rev = add(m.ModuleTemplateRevision, "Board", template_id=board_template, version_number=1, name="Control vertical board",
                        mount_kind="MODULE_BAY", module_bay_type_id=bay_type, geometry=board_geometry, module_places=[place])
        optic_template = add(m.ModuleTemplate, "SFP", name="Control SM transceiver")
        optic_rev = add(m.ModuleTemplateRevision, "SFP", template_id=optic_template, version_number=1, name="Control SM transceiver",
                        mount_kind="MODULE_PORT", module_port_type_id=socket_type, geometry=optic_geometry, transceiver={"fiber_type": "SM"})
        endpoint = add(m.ModuleEndpointDefinition, "SFP", module_revision_id=optic_rev, definition_key="optic", order_index=0,
                       display_name="Control optic", kind="CONNECTION_POINT", port_type_id=port)
        board_layout = initial_layout(bay, board_geometry, "VERTICAL", panel)
        board = add(m.ModuleInstallation, "Board", configuration_id=config, module_revision_id=board_rev,
                    bay_key="board", orientation="VERTICAL", layout=board_layout)
        optic_layout = initial_layout(nested_place(place, "upper"), optic_geometry, "HORIZONTAL", board_geometry)
        optic = add(m.ModuleInstallation, "SFP", configuration_id=config, module_revision_id=optic_rev,
                    parent_installation_id=board, bay_key="sfp", orientation="HORIZONTAL", layout=optic_layout)
        optic_point = add(m.ConnectionPoint, "SFP", physical_object_id=obj, cardinality=1)
        add(m.ModuleEndpointMapping, "SFP", installation_id=optic, definition_id=endpoint, connection_point_id=optic_point)

        objects = {index: (obj, label) for index, obj, label in objects}
        points = dict(points)
        route = []
        for index in range(1, 17):
            for role, left, right in (("cable", points[index-1][1], points[index][0]),
                                      ("internal", points[index][0], points[index][1])):
                conn = add(m.Connection, (role, index), point_a_id=left, point_b_id=right, cardinality=1)
                member = add(m.ConnectionMember, (role, index), connection_id=conn, index=1, point_a_member=1, point_b_member=1)
                cable = add(m.Cable, index, connection_id=conn, label=f"CTRL cable {index:02d}", fiber_type="SM") if role == "cable" else None
                route.append({"connection": conn, "member": member, "cable": cable, "from": left, "to": right})
        maps = {}
        for label, indices in {"AB": [0, 1], "ABC": [0, 1, 2], "ABCD": [0, 1, 2, 17]}.items():
            saved = add(m.SavedMap, label, name=f"Control {label}")
            variant = add(m.MapPresentationVariant, label, map_id=saved, name="Основной", default_face="FRONT",
                          automatic_layout={"hide_empty": True, "containers": {}})
            for i in indices:
                add(m.MapPlacement, (label, i), map_id=saved, physical_object_id=objects[i][0])
            boundary = route[2 if label == "AB" else 4]
            maps[label] = {"id": saved, "variant": variant, "members": [objects[i][0] for i in indices],
                           "labels": [objects[i][1] for i in indices], "racks": racks[:len(indices)],
                           "boundary": boundary, "remote_object": objects[2 if label == "AB" else 3][0]}
    print(json.dumps({"seed": 42, "fixture_rows_sha256": digest.hexdigest(), "maps": maps, "route": route,
                      "optic_point": optic_point, "optic_installation": optic, "board_installation": board,
                      "board_orientation": "VERTICAL", "board_layout": board_layout, "optic_layout": optic_layout}, default=str, indent=2))


def measure(fixture):
    with httpx.Client(base_url="http://127.0.0.1:8000", timeout=30, trust_env=False) as client:
        def post(path, query):
            start = perf_counter()
            response = client.post(path, json=query, headers={"X-NetMap-Perf-Measure": "1"})
            ms = (perf_counter() - start) * 1000
            response.raise_for_status()
            return {"elapsed_ms": ms, "sql": response.headers.get("X-NetMap-Perf-SQL-Queries"),
                    "bytes": len(response.content), "query": query, "response": response.json()}

        result = {"fixture_rows_sha256": fixture["fixture_rows_sha256"], "maps": {}}
        for label, saved in fixture["maps"].items():
            query = {"layer": "L1", "detail_level": "PHYSICAL_OBJECT", "include_cable_continuations": True,
                     "scope": {"include_entities": [{"ref_type": "CANONICAL_FACT", "entity_type": "PhysicalObject", "entity_id": oid}
                                                    for oid in saved["members"]], "include_location_subtrees": []}}
            artifact = post("/v1/topology/projection", query)
            doc = artifact["response"]
            visible = {ref["entity_id"] for node in doc["nodes"] for ref in node["source_refs"] if ref["entity_type"] == "PhysicalObject"}
            assert visible == set(saved["members"]), (label, visible)
            internal_cables = {identity for edge in doc["edges"] for kind, identity in refs(edge["source_refs"]) if kind == "Cable"}
            assert internal_cables == {step["cable"] for step in fixture["route"][:2 if label == "AB" else 4] if step["cable"]}, label
            dense, = [node["attributes"]["blueprint_presentation"] for node in doc["nodes"]
                      if ("PhysicalObject", saved["members"][0]) in refs(node["source_refs"])]
            assert len(dense["slots"]) == 49 and dense["panels"][0]["y"] == 0
            board, = dense["module_bodies"]
            assert board["installation_id"] == fixture["board_installation"]
            assert all(board[field] == fixture["board_layout"][field] for field in ("x", "y", "width", "height"))
            optic, = [slot for slot in dense["slots"] if slot.get("marker") == "TRANSCEIVER"]
            assert (optic["installation_id"], optic["connection_point_id"]) == (fixture["optic_installation"], fixture["optic_point"])
            continuation, = doc["l1_off_map_continuations"]
            expected = saved["boundary"]
            for role, identity in [("local_connection_point", expected["from"]), ("remote_connection_point", expected["to"]),
                                   ("remote_physical_object", saved["remote_object"]), ("cable", expected["cable"])]:
                assert continuation[role + "_ref"]["entity_id"] == identity, (label, role)
            assert {("Connection", expected["connection"]), ("ConnectionMember", expected["member"])} <= refs(continuation["source_refs"])
            result["maps"][label] = artifact
        route = fixture["route"]
        exact = post("/v1/traces/l1", {"from": {"point_id": route[0]["from"], "member_index": 1},
                                      "to": {"point_id": route[-1]["to"], "member_index": 1}})
        document = exact["response"]
        assert document["verdict"] == "REACHABLE" and len(document["edges"]) == len(route) == 32
        for edge, step in zip(document["edges"], route, strict=True):
            assert {("Connection", step["connection"]), ("ConnectionMember", step["member"]),
                    ("ConnectionPoint", step["from"]), ("ConnectionPoint", step["to"])} <= refs(edge["evidence_refs"])
            assert {identity for kind, identity in refs(edge["evidence_refs"]) if kind == "Cable"} == ({step["cable"]} if step["cable"] else set())
        result["exact"] = exact
        print(json.dumps(result, indent=2))


def refs(items):
    return {(item["entity_type"], item["entity_id"]) for item in items}


if __name__ == "__main__":
    require_confirmed_perf_database()
    if engine.url.host != "perf-db":
        raise SystemExit("Control fixture requires the isolated perf-db service")
    if sys.argv[1:] == ["seed"]:
        seed()
    elif len(sys.argv) == 3 and sys.argv[1] == "measure":
        measure(json.loads(Path(sys.argv[2]).read_text(encoding="utf-8-sig")))
    else:
        raise SystemExit("Usage: control.py seed | measure FIXTURE")
