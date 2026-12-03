const path = (kind, id, points, extra) => ({kind, id, points, ...extra});
const center = body => [body.x + body.w / 2, body.y + body.h + 12];
const elbow = ([ax, ay], [bx, by]) => {
  const midX = (ax + bx) / 2;
  return [[ax, ay], [midX, ay], [midX, by], [bx, by]];
};
const point = p => [p.x, p.y];

function continuationPick(portal) {
  const exact = type => {
    const matches = portal.source_refs.filter(ref => ref.ref_type === 'CANONICAL_FACT' && ref.entity_type === type);
    if (matches.length !== 1) throw Error(`Invalid ${type} provenance on continuation ${portal.id}`);
    return matches[0];
  };
  const cable = exact('Cable');
  if (cable.entity_id !== portal.cable_ref.entity_id) throw Error(`Conflicting Cable refs on ${portal.id}`);
  return {type: 'continuation', local: portal.local_connection_point_ref, remote: portal.remote_connection_point_ref,
    remoteObject: portal.remote_physical_object_ref, cable, connection: exact('Connection'),
    connectionMember: exact('ConnectionMember')};
}

export function route(data, {objects, points}) {
  const lines = [], exact = {};
  for (const edge of data.edges) {
    const pairs = edge.attributes.endpoint_pairs;
    const cables = [...new Map(pairs.filter(pair => pair.cable_ref)
      .map(pair => [pair.cable_ref.entity_id, {ref: pair.cable_ref, label: pair.cable_display_name}])).values()];
    if (!cables.length) continue;
    const a = objects.get(edge.from_node_id), b = objects.get(edge.to_node_id);
    const trunk = elbow(center(a), center(b));
    lines.push(path('route', edge.id, trunk, {pick: {type: 'route', cables: cables.map(c => c.ref)}, cables}));
    for (const pair of pairs) {
      if (!pair.cable_ref) continue;
      const from = points.get(pair.from_connection_point_id), to = points.get(pair.to_connection_point_id);
      const start = from.endpoints.get(pair.from_member_index), end = to.endpoints.get(pair.to_member_index);
      const entry = exact[pair.cable_ref.entity_id] ??= [];
      entry.push(path('cable', pair.connection_member_id,
        [point(start), point(from.attachment), ...trunk, point(to.attachment), point(end)],
        {pick: {type: 'cable', ref: pair.cable_ref}, evidence: {
          connection: pair.connection_id, member: pair.connection_member_id,
          from: [pair.from_connection_point_id, pair.from_member_index],
          to: [pair.to_connection_point_id, pair.to_member_index],
        }}));
    }
  }
  const portalCounters = new Map();
  for (const portal of data.continuations) {
    const body = objects.get(portal.local_node_id);
    const local = points.get(portal.local_connection_point_ref.entity_id);
    const count = portalCounters.get(portal.local_node_id) ?? 0;
    portalCounters.set(portal.local_node_id, count + 1);
    const x = body.x + body.w + 20 + count % 6 * 13, y = body.y + 10 + Math.floor(count / 6) * 15;
    lines.push(path('continuation', portal.id + ':line', [[local.px, local.py], [x, y]], {face: local.face, min: 1}));
    lines.push({kind: 'portal', id: portal.id, x: x - 5, y: y - 5, w: 10, h: 10, face: local.face, min: 1,
      pick: continuationPick(portal), evidence: portal.source_refs});
  }
  return {lines, exact};
}
