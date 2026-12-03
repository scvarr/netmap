import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';
import { prepare, visible, zoomFor, sceneVersion } from './scene.mjs';

const [results, data, inputs = results, c2] = process.argv.slice(2);
mkdirSync(data, {recursive: true});
mkdirSync(results, {recursive: true});
const read = file => JSON.parse(readFileSync(join(inputs, file), 'utf8'));
const write = (file, value) => {
  const bytes = JSON.stringify(value) + '\n';
  writeFileSync(join(data, file), bytes);
  return {bytes: Buffer.byteLength(bytes), sha256: createHash('sha256').update(bytes).digest('hex')};
};
const fixture = read('control-fixture.json'), control = read('control-api.json');
assert.equal(fixture.fixture_rows_sha256, control.fixture_rows_sha256);
const payloads = Object.fromEntries(['SMALL', 'MEDIUM', 'PORT_HEAVY'].map(name => [name, read(name + '-payload.json')]));
if (c2) {
  payloads.MEDIUM_BASE = payloads.MEDIUM;
  for (const name of ['MEDIUM', 'LARGE_FOCUS', 'LARGE_OVERVIEW']) {
    const file = join(c2, name + '-payload.json');
    if (existsSync(file)) payloads[name] = JSON.parse(readFileSync(file, 'utf8'));
    else if (name === 'LARGE_OVERVIEW' && existsSync(file + '.gz')) {
      payloads[name] = JSON.parse(gunzipSync(readFileSync(file + '.gz')));
    } else if (name !== 'LARGE_OVERVIEW') throw Error('Missing capture ' + file);
  }
}
for (const [scope, {query, response}] of Object.entries(control.maps)) {
  payloads[scope] = {seed: 42, fixture: fixture.fixture_rows_sha256, scope, map: fixture.maps[scope].id, query, response};
}
const passport = {}, readiness = {};
for (const [name, payload] of Object.entries(payloads)) {
  const scene = prepare(payload);
  if (['SMALL', 'MEDIUM', 'MEDIUM_BASE', 'PORT_HEAVY', 'LARGE_FOCUS', 'LARGE_OVERVIEW'].includes(name)) {
    const node = payload.response.nodes.find(n => n.source_refs.some(r => r.entity_id === scene.members[0]));
    const object = node.source_refs.find(ref => ref.entity_type === 'PhysicalObject');
    const bp = node.attributes.blueprint_presentation;
    const level = {SMALL: 0, MEDIUM: 1, MEDIUM_BASE: 1, PORT_HEAVY: 2, LARGE_FOCUS: 2, LARGE_OVERVIEW: 0}[name];
    const front = bp.slots.filter(s => s.connection_point_id && bp.panels.some(p => p.panel_key === s.panel_key && p.face === 'FRONT'));
    const points = new Map(node.attributes.connection_points.map(port => [port.connection_point_id, port]));
    const targets = front.map(slot => points.get(slot.connection_point_id));
    if (c2 && name === 'MEDIUM') targets.sort((a, b) => a.cardinality - b.cardinality);
    const focus = targets.slice(0, 4).map(port => {
      const member = port.members[0].index;
      return {id: port.cardinality > 1 ? port.connection_point_id + ':' + member : port.connection_point_id,
        pick: {type: 'point', ref: node.source_refs.find(ref => ref.entity_id === port.connection_point_id), member}};
    });
    assert.equal(new Set(focus.map(item => item.id)).size, 4);
    const singleton = focus.find(target => !target.id.includes(':'));
    const channel = payload.response.nodes.flatMap(n => {
      const bp = n.attributes.blueprint_presentation;
      return n.attributes.connection_points.filter(p => p.cardinality > 1 &&
        bp.slots.some(s => s.connection_point_id === p.connection_point_id && s.panel_key === 'FRONT'));
    })[0]?.connection_point_id;
    readiness[name] = {focus, ...(c2 ? {channel} : {}), arrival: level === 0
      ? {id: node.id, pick: {type: 'object', ref: object}}
      : level === 1 ? singleton : focus[0]};
    assert.ok(readiness[name].arrival);
  }
  const sceneHash = write(name + '-A.json', scene);
  if (name !== 'LARGE_OVERVIEW') {
    assert.deepEqual(sceneHash, write(name + '-A.json', prepare(JSON.parse(JSON.stringify(payload)))));
  }
  const counts = (face, temporary, level) => {
    const shapes = visible(scene, {face, temporary, level});
    const tally = {};
    for (const shape of shapes) tally[shape.kind] = (tally[shape.kind] ?? 0) + 1;
    return tally;
  };
  passport[name] = {sceneVersion, fixture: payload.fixture, sourceMap: payload.map, seed: payload.seed, scope: payload.scope,
    members: scene.members, bounds: scene.bounds, routes: payload.response.edges.length, exactCables: Object.keys(scene.exact).length,
    pairs: payload.response.edges.reduce((n, edge) => n + edge.attributes.endpoint_pairs.length, 0),
    payload: write(name + '-B.json', payload), scene: sceneHash,
    visible: Object.fromEntries(['FRONT', 'REAR', 'BOTH'].map(face => [face,
      [0, 1, 2].map(level => counts(face, face === 'BOTH', level))])),
    camera: {origin: [11, 11], fitMargin: 22, zoom: zoomFor[{SMALL: 0, MEDIUM: 1, MEDIUM_BASE: 1, LARGE_OVERVIEW: 0}[name] ?? 2],
      viewport: [1920, 1080], deviceScaleFactor: 1, lodThresholds: [1.3, 2]}};
  for (const levels of Object.values(passport[name].visible).filter(levels => levels[1].panel)) {
    assert.equal(new Set(levels.map(counts => JSON.stringify(counts))).size, 3, `Indistinct LOD in ${name}`);
  }
}

const source = payloads.AB.response.nodes.find(n => n.source_refs.some(r => r.entity_id === fixture.maps.AB.members[0]));
const optic = source.attributes.blueprint_presentation.slots.find(s => s.marker === 'TRANSCEIVER');
assert.equal(optic.connection_point_id, fixture.optic_point);
assert.equal(optic.installation_id, fixture.optic_installation);
const board = source.attributes.blueprint_presentation.module_bodies.find(b => b.installation_id === fixture.board_installation);
assert.ok(board.height * 180 > board.width * 580);
const dense = fixture.route[0].from;
assert.equal(source.attributes.blueprint_presentation.slots.find(s => s.connection_point_id === dense).display_name, 'P02');
const p01 = control.maps.AB.response.nodes.map(n => n.attributes.blueprint_presentation.slots.find(s => s.display_name === 'P01').connection_point_id);
assert.equal(new Set(p01).size, 2);

const heavy = payloads.PORT_HEAVY.response;
const bundle = heavy.edges.find(edge => new Set(edge.attributes.endpoint_pairs.map(pair => pair.cable_ref?.entity_id)).size > 1);
const candidates = [...new Map(bundle.attributes.endpoint_pairs.filter(pair => pair.cable_ref)
  .map(pair => [pair.cable_ref.entity_id, pair.cable_ref])).values()];
assert.ok(candidates.every(c => bundle.source_refs.some(r => r.entity_type === 'Cable' && r.entity_id === c.entity_id)));
const channel = payloads.SMALL.response.nodes.flatMap(n => {
  const bp = n.attributes.blueprint_presentation;
  return n.attributes.connection_points.filter(p => p.cardinality > 1 &&
    bp.slots.some(s => s.connection_point_id === p.connection_point_id && s.panel_key === 'FRONT'));
})[0];
assert.ok(channel.members.some(m => m.index === 2));
const oracle = {
  sceneVersion, dense, p01, board: fixture.board_installation, optic: fixture.optic_point, channel: channel.connection_point_id, readiness,
  bundle: {id: bundle.id, candidates, exact: candidates[0]},
  maps: Object.fromEntries(Object.entries(fixture.maps).map(([name, map]) => {
    const [portal] = payloads[name].response.l1_off_map_continuations;
    assert.equal(portal.local_connection_point_ref.entity_id, map.boundary.from);
    assert.equal(portal.remote_connection_point_ref.entity_id, map.boundary.to);
    assert.equal(portal.remote_physical_object_ref.entity_id, map.remote_object);
    assert.equal(portal.cable_ref.entity_id, map.boundary.cable);
    const evidence = (kind, id) => {
      const ref = portal.source_refs.find(r => r.entity_type === kind && r.entity_id === id && r.ref_type === 'CANONICAL_FACT');
      assert.ok(ref, `${name} ${kind} provenance`);
      return ref;
    };
    return [name, {members: map.members, portal: portal.id, local: map.boundary.from,
      remote: map.boundary.to, remoteObject: map.remote_object, cable: evidence('Cable', map.boundary.cable),
      connection: evidence('Connection', map.boundary.connection),
      connectionMember: evidence('ConnectionMember', map.boundary.member)}];
  })),
  exactTraceSteps: fixture.route.length,
};
writeFileSync(join(results, 'passports.json'), JSON.stringify(passport, null, 2) + '\n');
writeFileSync(join(results, 'oracle.json'), JSON.stringify(oracle, null, 2) + '\n');
