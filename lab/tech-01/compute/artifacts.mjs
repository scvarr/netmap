import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {gunzipSync, gzipSync} from 'node:zlib';
import {prepare, visible} from '../reference/scene.mjs';

const [out, results] = process.argv.slice(2);
const previous = new URL('../results/', import.meta.url);
const read = file => readFileSync(new URL(file, previous));
const c2 = 'LAB-03C2/';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const view = {face: 'FRONT', temporary: false, level: 0};
const passports = {};
mkdirSync(out, {recursive: true});
function write(name, value) {
  const bytes = Buffer.from(JSON.stringify(value) + '\n');
  writeFileSync(join(out, name + '.json'), bytes);
  passports[name] = {bytes: bytes.length, gzipBytes: gzipSync(bytes, {level: 1}).length, sha256: sha(bytes)};
}

for (const [name, bytes] of [
  ['MEDIUM42', read('LAB-03A/MEDIUM-payload.json')],
  ['MEDIUM43', read(c2 + 'MEDIUM-payload.json')],
  ['FOCUS', read(c2 + 'LARGE_FOCUS-payload.json')],
  ['AREA', readFileSync(join(results, 'LARGE_AREA-payload.json'))],
  ['PORT_HEAVY', read('LAB-03A/PORT_HEAVY-payload.json')],
]) write(name, JSON.parse(bytes));
const control = JSON.parse(read('LAB-03A/control-api.json'));
for (const [scope, {query, response}] of Object.entries(control.maps)) write(scope, {scope, query, response});

const input = gunzipSync(read(c2 + 'LARGE_OVERVIEW-payload.json.gz'));
assert.equal(sha(input), read(c2 + 'overview-uncompressed-sha256.txt').toString().trim());
const source = JSON.parse(input);
const area = JSON.parse(readFileSync(join(out, 'AREA.json')));
const focus = JSON.parse(readFileSync(join(out, 'FOCUS.json')));
assert.equal(area.fixture, source.fixture);
assert.equal(focus.fixture, source.fixture);
assert.ok(focus.query.scope.include_entities.every(ref =>
  area.query.scope.include_entities.some(member => member.entity_id === ref.entity_id)));

const begin = performance.now();
const scene = prepare(source);
const rawSceneMs = performance.now() - begin;
write('FULL', scene);
const acceptedFull = JSON.parse(read(c2 + 'passports.json')).LARGE_OVERVIEW.scene;
assert.equal(passports.FULL.bytes, acceptedFull.bytes);
assert.equal(passports.FULL.sha256, acceptedFull.sha256);
const start = performance.now();
const {version, scope, members, bounds} = scene;
const groupByOwner = new Map();
const ownerByNode = new Map();
const groups = source.provenance.requests.map(({owners, sha256}) => ({
  owners, sha256, nodes: [], edges: [], l1_off_map_continuations: [],
}));
groups.forEach(({owners}, i) => owners.forEach(owner => {
  assert.ok(!groupByOwner.has(owner));
  groupByOwner.set(owner, i);
}));
assert.deepEqual([...groupByOwner.keys()].sort(), [...scene.members].sort());
assert.ok(area.query.scope.include_entities.every(({entity_id}) => groupByOwner.has(entity_id)));
function groupByNode(id) { return groupByOwner.get(ownerByNode.get(id)); }
for (const node of source.response.nodes) {
  const owner = node.source_refs.find(ref => ref.entity_type === 'PhysicalObject').entity_id;
  ownerByNode.set(node.id, owner);
  groups[groupByOwner.get(owner)].nodes.push(node);
}
const edgeGroups = new Map();
for (const edge of source.response.edges) {
  const group = groupByNode(edge.from_node_id);
  assert.equal(group, groupByNode(edge.to_node_id), edge.id);
  edgeGroups.set(edge.id, group);
  groups[group].edges.push(edge);
}
for (const portal of source.response.l1_off_map_continuations) {
  groups[groupByNode(portal.local_node_id)].l1_off_map_continuations.push(portal);
}
const areas = members.map(owner => groupByOwner.get(owner));
const original = visible(scene, view);
const shapes = original.map(shape => {
  if (shape.kind !== 'route') return shape;
  const {cables, pick, ...primitive} = shape;
  return {...primitive, pick: {type: 'route-group', route: shape.id, area: edgeGroups.get(shape.id)}};
});
const compact = {version, scope, members, bounds, areas, shapes, exact: {}};
const derivedMs = performance.now() - start;
const {nodes, edges, l1_off_map_continuations, ...envelope} = source.response;
const byRoute = new Map(original.filter(s => s.kind === 'route').map(s => [s.id, s]));
for (const [i, group] of groups.entries()) {
  const {owners, sha256, ...arrays} = group;
  const query = { ...source.query, scope: {...source.query.scope,
    include_entities: owners.map(entity_id => ({ref_type: 'CANONICAL_FACT', entity_type: 'PhysicalObject', entity_id}))} };
  const replay = {fixture: source.fixture, map: source.map, scope: 'AREA', query,
    response: {...envelope, ...arrays}, provenance: {snapshotBatch: i, originalHttpSha256: sha256}};
  const scoped = prepare(replay);
  for (const shape of scoped.shapes.filter(s => s.kind === 'route')) {
    assert.deepEqual(shape.pick, byRoute.get(shape.id).pick);
    byRoute.delete(shape.id);
  }
  write('group-' + i, replay);
}
assert.equal(byRoute.size, 0);
assert.deepEqual(shapes.map(({pick, cables, ...shape}) => shape),
  original.map(({pick, cables, ...shape}) => shape));
assert.deepEqual(shapes.filter(s => s.kind !== 'route').map(s => s.pick),
  original.filter(s => s.kind !== 'route').map(s => s.pick));
write('OVERVIEW', compact);
writeFileSync(join(results, 'passports.json'), JSON.stringify({
  provenance: {...source.provenance, requests: source.provenance.requests.map(({owners, ...request}) =>
    ({members: owners.length, ...request}))},
  source: {sha256: sha(input), bytes: input.length, fixture: source.fixture, map: source.map},
  scene: {bounds, members: members.length, shapes: shapes.length, routes: edgeGroups.size, groups: groups.length,
    rawSceneMs, derivedMs, geometryAndNonRoutePicksEqual: true, exactRouteGroupsEqual: true},
  files: passports,
}, null, 2) + '\n');
