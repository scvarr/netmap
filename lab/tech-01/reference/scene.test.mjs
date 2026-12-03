import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { index } from './hit.mjs';
import { prepare, selectionOverlay, visible } from './scene.mjs';

const raw = file => JSON.parse(readFileSync(new URL('../results/LAB-03A/' + file, import.meta.url), 'utf8'));
const control = raw('control-api.json').maps;
const front = (scene, level, face = 'FRONT') => visible(scene, {face, level});

test('selection overlay follows only the exact visible channel', () => {
  const scene = prepare(raw('SMALL-payload.json'));
  const focus = front(scene, 2);
  const channel = focus.find(shape => shape.pick?.member === 2);
  assert.ok(channel);
  const {id, x, y, w, h, pick} = channel;
  assert.deepEqual(selectionOverlay(focus, pick), {kind: 'selection', target: id, x, y, w, h});
  assert.equal(selectionOverlay(front(scene, 1), pick), null);
  assert.equal(selectionOverlay(front(scene, 0), pick), null);
  assert.equal(selectionOverlay(front(scene, 2, 'REAR'), pick), null);
  assert.notDeepEqual(selectionOverlay(focus, {...pick, member: 1}), selectionOverlay(focus, pick));
});

test('continuations with the same endpoints have separate hit areas and exact source refs', () => {
  const payload = structuredClone(control.AB);
  const [first] = payload.response.l1_off_map_continuations;
  const [donor] = control.ABC.response.l1_off_map_continuations;
  const exactTypes = {Cable: 'cable', Connection: 'connection', ConnectionMember: 'connectionMember'};
  const exactRefs = refs => refs.filter(ref => Object.hasOwn(exactTypes, ref.entity_type));
  // Deliberately coincident endpoints in a unit case. Each exact ref triple comes from a recorded response.
  const second = {...first, id: donor.id, cable_ref: donor.cable_ref,
    source_refs: [...first.source_refs.filter(ref => !Object.hasOwn(exactTypes, ref.entity_type)), ...exactRefs(donor.source_refs)]};
  payload.response.l1_off_map_continuations.push(second);
  const scene = prepare({...payload, scope: 'AB'});
  const shapes = front(scene, 1), hit = index(shapes);
  const actual = [first, second].map(portal => {
    const marker = shapes.find(shape => shape.id === portal.id);
    assert.ok(marker);
    const chosen = hit(marker.x + marker.w / 2, marker.y + marker.h / 2);
    assert.deepEqual(chosen, {type: 'continuation', local: portal.local_connection_point_ref,
      remote: portal.remote_connection_point_ref, remoteObject: portal.remote_physical_object_ref,
      ...Object.fromEntries(exactRefs(portal.source_refs).map(ref => [exactTypes[ref.entity_type], ref]))});
    assert.equal(index(front(scene, 0))(marker.x + marker.w / 2, marker.y + marker.h / 2), null);
    return chosen;
  });
  assert.deepEqual(actual[0].local, actual[1].local);
  assert.deepEqual(actual[0].remote, actual[1].remote);
  for (const key of Object.values(exactTypes)) assert.notDeepEqual(actual[0][key], actual[1][key]);
});
