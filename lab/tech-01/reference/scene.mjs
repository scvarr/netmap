import { route } from './routing.mjs';

export const lod = zoom => zoom < 1.3 ? 0 : zoom < 2 ? 1 : 2;
export const zoomFor = [1, 1.5, 2.2];
export const sceneVersion = 'LAB-03A-REV-01';
export const ref = (entity_type, entity_id) => ({ref_type: 'CANONICAL_FACT', entity_type, entity_id});
export const value = (type, reference, extra = {}) => ({type, ref: reference, ...extra});
const byId = (a, b) => a.id < b.id ? -1 : Number(a.id > b.id);

export function normalize(payload) {
  const { response, query, scope } = payload;
  if (response.layer !== 'L1' || response.detail_level !== 'PHYSICAL_OBJECT') throw Error('Expected physical L1');
  const members = query.scope.include_entities.map(item => item.entity_id);
  const nodes = response.nodes.map(node => {
    const object = node.source_refs.find(item => item.entity_type === 'PhysicalObject');
    if (!object || !node.attributes.blueprint_presentation) throw Error('Expected configured object');
    return {...node, object};
  }).sort((a, b) => members.indexOf(a.object.entity_id) - members.indexOf(b.object.entity_id));
  if (new Set(members).size !== nodes.length || nodes.some((node, i) => node.object.entity_id !== members[i])) {
    throw Error('Projection membership differs from scope');
  }
  return { scope, members, nodes, edges: [...response.edges].sort(byId),
    continuations: [...response.l1_off_map_continuations].sort(byId) };
}

const box = (kind, id, x, y, w, h, extra = {}) => ({kind, id, x, y, w, h, ...extra});
const label = (id, x, y, text, min = 0, face) => ({kind: 'text', id, x, y, text, min, face});

export function layout(data) {
  const cols = ['AB', 'ABC', 'ABCD'].includes(data.scope) ? 2 : Math.min(8, Math.ceil(Math.sqrt(data.nodes.length)));
  const maxW = Math.max(...data.nodes.map(n => n.attributes.blueprint_presentation.body.width));
  const maxH = Math.max(...data.nodes.map(n => n.attributes.blueprint_presentation.body.height));
  const gridW = maxW + 140, gridH = maxH + 110;
  const objects = new Map(), points = new Map(), shapes = [];
  data.nodes.forEach(({id, attributes, object, label: title}, i) => {
    const x = 35 + (i % cols) * gridW, y = 55 + Math.floor(i / cols) * gridH;
    const bp = attributes.blueprint_presentation;
    const {width: w, height: h} = bp.body;
    const body = box('body', id, x, y, w, h, {pick: value('object', object)});
    objects.set(id, body);
    shapes.push(body, label(id + ':label', x, y - 10, title));
    const panels = new Map(bp.panels.map(panel => [panel.panel_key, panel]));
    for (const panel of panels.values()) {
      shapes.push(box('panel', id + ':' + panel.panel_key, x + panel.x, y + panel.y,
        panel.width, panel.height, {face: panel.face, min: 1}));
    }
    for (const module of bp.module_bodies ?? []) {
      const panel = panels.get(module.panel_key);
      shapes.push(box('board', module.installation_id,
        x + panel.x + module.x * panel.width, y + panel.y + module.y * panel.height,
        module.width * panel.width, module.height * panel.height,
        {face: panel.face, min: 1, pick: value('module', ref('ModuleInstallation', module.installation_id))}));
    }
    for (const socket of bp.module_sockets ?? []) {
      const panel = panels.get(socket.panel_key);
      if (socket.installed) continue;
      const {x: sx, y: sy} = socket.panel_local_position;
      shapes.push(box('socket', id + ':' + socket.socket_key, x + panel.x + panel.width * sx - 6,
        y + panel.y + panel.height * sy - 6, 12, 12, {face: panel.face, min: 2, blocker: true}));
    }
    const connectionPoints = new Map(attributes.connection_points.map(point => [point.connection_point_id, point]));
    for (const slot of bp.slots) {
      if (!slot.connection_point_id) continue;
      const panel = panels.get(slot.panel_key);
      const px = x + panel.x + panel.width * slot.panel_local_position.x;
      const py = y + panel.y + panel.height * slot.panel_local_position.y;
      const kind = slot.marker === 'TRANSCEIVER' ? 'optic' : 'anchor';
      const identity = slot.connection_point_id;
      const point = ref('ConnectionPoint', identity);
      const members = connectionPoints.get(identity).members;
      const anchor = box(kind, identity, px - 7, py - 7, 14, 14, {
        face: panel.face, min: 1, max: members.length > 1 ? 1 : 2,
        pick: value('point', point, members.length === 1 ? {member: members[0].index} : {}),
      });
      const attachment = { x: x + w * slot.external_attachment.x, y: y + h * slot.external_attachment.y };
      const endpoints = new Map();
      for (const [j, member] of members.entries()) {
        const mx = px + (j - (members.length - 1) / 2) * 7;
        endpoints.set(member.index, {x: mx, y: py});
        if (members.length > 1) {
          shapes.push(box(kind, identity + ':' + member.index, mx - 3, py - 6, 6, 12,
            {face: panel.face, min: 2, pick: value('point', point, {member: member.index})}));
        }
      }
      points.set(identity, {px, py, attachment, endpoints, face: panel.face});
      shapes.push(anchor, label(identity + ':label', px - 8, py + 18, slot.display_name, 2, panel.face));
    }
  });
  return {objects, points, shapes, bounds: [cols * gridW, Math.ceil(data.nodes.length / cols) * gridH]};
}

export function prepare(payload, timing = () => {}) {
  const measure = (name, fn) => {
    const start = performance.now();
    const result = fn();
    timing(name, performance.now() - start);
    return result;
  };
  const data = measure('normalize', () => normalize(payload));
  const geometry = measure('layout', () => layout(data));
  const {lines, exact} = measure('routing', () => route(data, geometry));
  return {version: sceneVersion, scope: data.scope, members: data.members, bounds: geometry.bounds,
    shapes: [...lines, ...geometry.shapes], exact };
}

export function selectionOverlay(primitives, selected) {
  if (!['object', 'point', 'module'].includes(selected?.type)) return null;
  const shape = primitives.find(({pick}) => pick?.type === selected.type &&
    pick.ref.entity_id === selected.ref.entity_id && pick.ref.entity_type === selected.ref.entity_type &&
    pick.ref.ref_type === selected.ref.ref_type && pick.member === selected.member);
  if (!shape) return null;
  const {id, x, y, w, h} = shape;
  return {kind: 'selection', target: id, x, y, w, h};
}

export function visible(scene, {face, temporary, level, cable}) {
  const shown = shape => (!shape.face || shape.face === face || temporary) &&
    level >= (shape.min ?? 0) && level <= (shape.max ?? 2);
  return [...scene.shapes.filter(shown), ...(cable ? scene.exact[cable]?.filter(shown) ?? [] : [])];
}
