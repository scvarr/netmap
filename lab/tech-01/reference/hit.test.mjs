import assert from 'node:assert/strict';
import test from 'node:test';
import { index } from './hit.mjs';

test('an empty socket masks the body without fabricating a canonical selection', () => {
  const object = {type: 'object', ref: {entity_type: 'PhysicalObject', entity_id: 'object'}};
  const hit = index([{x: 0, y: 0, w: 80, h: 80, pick: object},
    {x: 20, y: 20, w: 10, h: 10, blocker: true}]);
  assert.equal(hit(25, 25), null);
  assert.deepEqual(hit(15, 25), object);
  assert.equal(hit(-1, -1), null);
});

test('neighboring members never inherit a label or hit from the gap', () => {
  const member = index([
    {x: 10, y: 10, w: 6, h: 12, pick: {type: 'point', member: 1}},
    {x: 17, y: 10, w: 6, h: 12, pick: {type: 'point', member: 2}},
  ]);
  assert.equal(member(15, 16).member, 1);
  assert.equal(member(16.5, 16), null);
  assert.equal(member(18, 16).member, 2);
});
