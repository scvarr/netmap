"""Deterministic CURRENT fixture, run inside the isolated LAB-01 backend."""

import argparse
import hashlib
import json
import random
from dataclasses import dataclass

from sqlalchemy import func, insert, select, text
from sqlalchemy.engine import make_url

from app import models as m
from app.database import SessionLocal, engine
from perf.generate import reset, stable_id


@dataclass(frozen=True)
class Profile:
    objects: int
    racks: int
    locations: int
    points: int
    positions: int
    cables: int
    internal_pairs: int
    depth: int
    maps: int


PROFILES = {
    "SMALL": Profile(64, 8, 16, 1536, 2048, 512, 256, 3, 2),
    "MEDIUM": Profile(512, 32, 64, 16384, 20480, 6144, 4096, 4, 4),
    "PORT_HEAVY": Profile(256, 16, 32, 18432, 24576, 6144, 6144, 4, 4),
    "LARGE": Profile(4096, 256, 512, 131072, 163840, 49152, 32768, 5, 8),
}


def build(session, name, profile, seed, digest):
    def key(*parts):
        return stable_id(seed, "LAB-01", *parts)

    def save(model, rows):
        rows = list(rows)
        for row in rows:
            digest.update(json.dumps([model.__tablename__, row], sort_keys=True, default=str).encode() + b"\n")
        for start in range(0, len(rows), 4000):
            session.execute(insert(model), rows[start:start + 4000])

    prefix = f"LAB {name} {seed}"
    levels = profile.depth - 1
    non_racks = profile.locations - profile.racks
    for i in range(profile.locations):
        if i == 0:
            parent = None
        elif i < levels:
            parent = i - 1
        elif i < non_racks:
            parent = levels - 2
        else:
            deepest_level = range(levels - 1, non_racks)
            parent = deepest_level[(i - non_racks) % len(deepest_level)]
        save(m.Location, [{"id": key("location", i), "name": f"{prefix} {'Rack' if i >= non_racks else 'Area'} {i:03d}",
                           "type": "rack" if i >= non_racks else "area", "parent_location_id": key("location", parent) if parent is not None else None}])

    point_plan = [profile.points // profile.objects] * profile.objects
    if name == "PORT_HEAVY":
        point_plan[:4] = [96, 96, 96, 96]
        point_plan[-4:] = [48, 48, 48, 48]
    assert sum(point_plan) == profile.points
    doubles, remainder = divmod(profile.positions - profile.points, profile.objects)
    assert remainder == 0
    pairs, remainder = divmod(profile.internal_pairs, profile.objects)
    assert remainder == 0

    save(m.PortType, [{"id": key("type", size), "name": f"{prefix} fiber {size}", "color": "#355C8A", "medium": "FIBER",
                       "members": [str(j + 1) for j in range(size)], "is_active": True, "compatibility_mode": "SAME_TYPE"} for size in (1, 2)])
    shapes = [(size, 2 * doubles if i % 4 >= 2 else 0) for i, size in enumerate(point_plan)]
    for size, multi in sorted(set(shapes)):
        shape = (size, multi)
        save(m.BaseTemplate, [{"id": key("template", *shape), "name": f"{prefix} Panel {size}/{multi}"}])
        revision = key("revision", *shape)
        save(m.BaseTemplateRevision, [{"id": revision, "template_id": key("template", *shape), "version_number": 1,
                                       "default_physical_object_class": "patch_panel", "body_kind": "RECTANGLE",
                                       "name": f"{prefix} Panel {size}", "width": 420, "height": 372, "fill_color": "#355C8A"}])
        save(m.PresentationPanel, [{"id": key("panel", *shape, face), "base_revision_id": revision, "panel_key": face, "face": face,
                                   "panel_number": number, "display_name": face, "x": 0, "y": (number - 1) * 192, "width": 420, "height": 180}
                                  for number, face in enumerate(("FRONT", "REAR"), 1)])
        save(m.BuiltInEndpointDefinition, [{"id": key("definition", *shape, j), "base_revision_id": revision, "slot_key": f"p{j}",
                                            "display_name": f"P{j // 2 + 1:02d}", "kind": "CONNECTION_POINT", "cardinality": 1 + (j < multi),
                                            "port_type_id": key("type", 1 + (j < multi)), "panel_key": ("FRONT", "REAR")[j % 2],
                                            "position_x": (j // 2 % 12 + 1) / 13, "position_y": (j // 24 + 1) / 5} for j in range(size)])

    objects = [key("object", i) for i in range(profile.objects)]
    save(m.PhysicalObject, [{"id": oid, "location_id": key("location", non_racks + i % profile.racks)} for i, oid in enumerate(objects)])
    save(m.EntityMetadata, [{"id": key("object-meta", i, field), "physical_object_id": oid, "key": field, "value": value}
                            for i, oid in enumerate(objects) for field, value in (("alias.display", f"LAB-{seed}-{i:04d}"), ("class", "patch_panel"))])
    save(m.ObjectConfiguration, [{"id": key("config", i), "physical_object_id": oid, "base_revision_id": key("revision", *shapes[i])}
                                 for i, oid in enumerate(objects)])
    points = [[key("point", i, j) for j in range(size)] for i, size in enumerate(point_plan)]
    save(m.ConnectionPoint, [{"id": point, "physical_object_id": oid, "cardinality": 1 + (j < multi)}
                             for oid, row, (_, multi) in zip(objects, points, shapes) for j, point in enumerate(row)])
    save(m.BuiltInEndpointMapping, [{"id": key("mapping", i, j), "configuration_id": key("config", i),
                                    "definition_id": key("definition", *shapes[i], j), "connection_point_id": point}
                                   for i, row in enumerate(points) for j, point in enumerate(row)])

    # Match each physical member at most once externally and once internally.
    local = [[(point, channel) for j, point in enumerate(row) for channel in range(1, 2 + (j < multi))]
             for row, (_, multi) in zip(points, shapes)]
    internal = []
    link_mappings = {}
    for size, multi in sorted(set(shapes)):
        shape = (size, multi)
        ordered = [(j, channel) for j in range(0, size, 2) for channel in range(1, 2 + (j < multi))]
        link_mappings[shape] = ordered[:pairs]
        groups = {}
        for j, channel in link_mappings[shape]:
            groups.setdefault(j, []).append({"from_member_index": channel, "to_member_index": channel})
        save(m.BaseInternalLink, [{"id": key("base-link", *shape, j), "base_revision_id": key("revision", *shape),
                                  "slot_a_id": key("definition", *shape, j), "slot_b_id": key("definition", *shape, j + 1),
                                  "member_mappings": mappings} for j, mappings in groups.items()])
    for shape, row in zip(shapes, points):
        internal.extend(((row[j], channel), (row[j + 1], channel)) for j, channel in link_mappings[shape])

    group_size = 48 if name == "PORT_HEAVY" else min(16, len(local[0]))
    group_left = local[0][::2][:group_size] if name == "PORT_HEAVY" else local[0][:group_size]
    group_right = local[1][::2][:group_size] if name == "PORT_HEAVY" else local[1][:group_size]
    reserved = list(zip(group_left, group_right))
    reserved_members = set(group_left + group_right)
    external = reserved.copy()
    rng = random.Random(seed)
    for i in range(0, len(local), 2):
        multi_left = set(points[i][:shapes[i][1]])
        multi_right = set(points[i + 1][:shapes[i + 1][1]])
        for multi in (False, True):
            left = [end for end in local[i] if end not in reserved_members and (end[0] in multi_left) == multi]
            right = [end for end in local[i + 1] if end not in reserved_members and (end[0] in multi_right) == multi]
            rng.shuffle(left)
            rng.shuffle(right)
            external.extend(zip(left, right))
    remaining = external[group_size:]
    rng.shuffle(remaining)
    external = reserved + remaining[:profile.cables - group_size]
    assert len(external) == profile.cables and len(internal) == profile.internal_pairs
    assert all(len(set(ends)) == len(ends) for ends in (list(end for link in external for end in link), list(end for link in internal for end in link)))
    free_pairs = []
    bulk_objects = []
    if name == "PORT_HEAVY":
        occupied = {member for link in external for member in link}
        for i in range(0, 4, 2):
            free_by_type = []
            for index in (i, i + 1):
                multi = set(points[index][:shapes[index][1]])
                free = [member for member in local[index] if member not in occupied]
                free_by_type.append([[member for member in free if (member[0] in multi) == group] for group in (False, True)])
            candidate = [pair for left, right in zip(*free_by_type) for pair in zip(left, right)]
            if len(candidate) >= 48:
                free_pairs = candidate[:48]
                bulk_objects = objects[i:i + 2]
                break

    def bulk_endpoint(address):
        return {"kind": "CONNECTION_POINT", "connection_point_id": address[0], "member_index": address[1]}

    internal_by_points = {}
    for (a, channel_a), (b, channel_b) in internal:
        internal_by_points.setdefault((a, b), []).append((channel_a, channel_b))
    for role, connections in (("internal", list(internal_by_points.items())),
                              ("external", [((a, b), [(channel_a, channel_b)]) for (a, channel_a), (b, channel_b) in external])):
        save(m.Connection, [{"id": key(role, i), "point_a_id": a, "point_b_id": b, "cardinality": len(members)}
                            for i, ((a, b), members) in enumerate(connections)])
        save(m.ConnectionMember, [{"id": key(role, "member", i, j), "connection_id": key(role, i), "index": j,
                                   "point_a_member": a, "point_b_member": b}
                                  for i, (_, members) in enumerate(connections) for j, (a, b) in enumerate(members, 1)])
    save(m.Cable, [{"id": key("cable", i), "connection_id": key("external", i), "label": f"LAB-{seed}-C{i:05d}",
                    "fiber_type": "SM"} for i in range(len(external))])

    maps = {}
    memberships = {}
    for i in range(profile.maps):
        scope = (["OVERVIEW", "FOCUS"] if profile.maps == 2 else ["OVERVIEW", "FOCUS", "AREA"])[i:i + 1]
        label = scope[0] if scope else f"AREA-{i}"
        size = profile.objects if i == 0 else 2 if i == 1 else 64
        map_id, variant = key("map", i), key("variant", i)
        maps[label] = map_id
        memberships[label] = size
        save(m.SavedMap, [{"id": map_id, "name": f"{prefix} {i} {label}"}])
        save(m.MapPresentationVariant, [{"id": variant, "map_id": map_id, "name": "Основной",
                                         "automatic_layout": {"hide_empty": True, "containers": {}}, "default_face": "FRONT"}])
        save(m.MapPlacement, [{"id": key("placement", i, j), "map_id": map_id, "physical_object_id": oid}
                              for j, oid in enumerate(objects[:size])])

    return {"maps": maps, "memberships": memberships, "focus_objects": objects[:2], "focus_points": points[0][:2],
            "rack_ids": [key("location", non_racks + i) for i in range(4)], "first_cable": key("cable", 0),
            "bulk_preview_pairs": [{"source": bulk_endpoint(a), "target": bulk_endpoint(b), "fiber_type": "SM"} for a, b in free_pairs],
            "bulk_objects": bulk_objects,
            "pairs": [{"from": {"point_id": a[0], "member_index": a[1]}, "to": {"point_id": b[0], "member_index": b[1]}} for a, b in reserved]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("profile", choices=PROFILES)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--copies", type=int, choices=(1, 10), default=1)
    args = parser.parse_args()
    url = make_url(str(engine.url))
    if url.host != "perf-db" or url.database != "netmap_perf":
        raise SystemExit("LAB-01 requires the internal perf-db/netmap_perf address")
    profile = PROFILES[args.profile]
    digest = hashlib.sha256()
    passports = []
    with SessionLocal.begin() as session:
        reset(session)
        for copy in range(args.copies):
            passports.append(build(session, args.profile, profile, args.seed + 1000 * copy, digest))
        models = (m.Location, m.PhysicalObject, m.ConnectionPoint, m.Connection, m.ConnectionMember,
                  m.Cable, m.BuiltInEndpointMapping, m.ModuleInstallation, m.SavedMap, m.MapPlacement)
        counts = {model.__tablename__: session.scalar(select(func.count()).select_from(model)) for model in models}
        counts["channel_positions"] = session.scalar(select(func.sum(m.ConnectionPoint.cardinality)))
        counts["internal_pairs"] = counts["connection_members"] - counts["cables"]
        counts["racks"] = session.scalar(select(func.count()).select_from(m.Location).where(m.Location.type == "rack"))
        actual_depth = session.scalar(text("""
            WITH RECURSIVE tree AS (
                SELECT id, 1 AS depth FROM locations WHERE parent_location_id IS NULL
                UNION ALL
                SELECT child.id, tree.depth + 1
                FROM locations AS child JOIN tree ON child.parent_location_id = tree.id
            )
            SELECT max(depth) FROM tree
        """))
        expected = {"physical_objects": profile.objects, "racks": profile.racks, "locations": profile.locations,
                    "connection_points": profile.points, "channel_positions": profile.positions, "cables": profile.cables,
                    "internal_pairs": profile.internal_pairs, "saved_maps": profile.maps}
        if actual_depth != profile.depth or any(counts[key] != value * args.copies for key, value in expected.items()):
            raise RuntimeError(f"LAB fixture counts differ from the profile: depth={actual_depth}, counts={counts}")
    print(json.dumps({"profile": args.profile, "seed": args.seed, "copies": args.copies, "counts": counts,
                      "location_depth": actual_depth, "fixture_rows_sha256": digest.hexdigest(), **passports[0]}, default=str, indent=2))


if __name__ == "__main__":
    main()
