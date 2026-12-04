import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {index as grid} from '../reference/hit.mjs';
import {prepare, visible} from '../reference/scene.mjs';
import {brute, probes} from './oracle.mjs';
import {buildIndex, indexBuffers, lookup} from './spatial.mjs';

const [data, name] = process.argv.slice(2);
const source = JSON.parse(readFileSync(join(data, name + '.json')));
const scene = ['FULL', 'OVERVIEW'].includes(name) ? source : prepare(source);
const measure = fn => {
  const start = performance.now(), result = fn();
  return {result, ms: performance.now() - start};
};
const fullView = {face: 'FRONT', temporary: false, level: ['FULL', 'OVERVIEW'].includes(name) ? 0 : 2};
const cable = Object.keys(scene.exact)[0];
const views = [fullView];
if (fullView.level === 2) views.push({...fullView, level: 1}, {...fullView, face: 'REAR'},
  {...fullView, temporary: true, cable}, {...fullView, cable});
for (const view of views) {
  const shapes = visible(scene, view);
  const tree = buildIndex(shapes);
  const old = name.startsWith('MEDIUM') ? grid(shapes) : null;
  let count = 0;
  for (const [x, y] of probes(shapes)) {
    const expected = brute(shapes, x, y);
    assert.deepEqual(lookup(shapes, tree, x, y), expected, [name, JSON.stringify(view), x, y].join(' '));
    if (old) assert.deepEqual(old(x, y), expected);
    count++;
  }
  console.log(JSON.stringify({name, view, probes: count, wrong: 0, visible: shapes.length}));
}

const objects = {type: 'object', ref: {entity_id: 'object'}}, link = {type: 'cable', ref: {entity_id: 'cable'}};
const synthetic = [{x: -64, y: -64, w: 128, h: 128, pick: objects},
  {points: [[-64, 0], [0, 0], [0, 64], [0, 64]], pick: link},
  {x: 0, y: -2, w: 2, h: 4, blocker: true}];
const syntheticIndex = buildIndex(synthetic);
for (const [x, y, expected] of [[0, 0, null], [-64, 5, link], [-64, 5.01, objects],
  [5, 64, link], [0, 69.01, null], [64, 64, objects], [-68, -4, null], [4, -4, objects]]) {
  assert.deepEqual(lookup(synthetic, syntheticIndex, x, y), expected);
  assert.deepEqual(brute(synthetic, x, y), expected);
}
console.log(JSON.stringify({synthetic: true, probes: 8, wrong: 0}));

if (['FULL', 'MEDIUM42', 'MEDIUM43'].includes(name)) {
  const shapes = visible(scene, fullView);
  const cases = probes(shapes);
  function gridBounds(shape) {
    const dimensions = shape.points
      ? [Math.min(...shape.points.map(p => p[0])) - 5, Math.min(...shape.points.map(p => p[1])) - 5,
         Math.max(...shape.points.map(p => p[0])) + 5, Math.max(...shape.points.map(p => p[1])) + 5]
      : [shape.x, shape.y, shape.x + shape.w, shape.y + shape.h];
    return dimensions.map(coord => Math.floor(coord / 64));
  }
  const grids = shapes.filter(shape => shape.pick || shape.blocker).map(gridBounds);
  const legacyEntries = grids.reduce((sum, [x, y, right, bottom]) => sum + (right - x + 1) * (bottom - y + 1), 0);
  const candidateCount = cases.map(([x, y]) => grids.filter(([left, top, right, bottom]) =>
    Math.floor(x / 64) >= left && Math.floor(x / 64) <= right &&
    Math.floor(y / 64) >= top && Math.floor(y / 64) <= bottom).length);
  for (const variant of name === 'FULL' ? ['packed'] : ['grid', 'packed']) {
    for (let i = -5; i < 50; i++) {
      global.gc?.();
      const before = process.memoryUsage();
      const build = measure(() => variant === 'packed' ? buildIndex(shapes) : grid(shapes));
      const after = process.memoryUsage();
      const stats = {candidates: 0};
      const search = measure(() => {
        for (const [x, y] of cases) {
          if (variant === 'packed') lookup(shapes, build.result, x, y, stats);
          else build.result(x, y);
        }
      });
      console.log(JSON.stringify({name, variant, i, probes: cases.length, buildMs: build.ms, searchMs: search.ms,
        entries: variant === 'packed' ? build.result.records.length / 2 : legacyEntries,
        legacyEntries, legacyRouteEntries: shapes.filter(s => s.kind === 'route').map(gridBounds)
          .reduce((sum, [x, y, right, bottom]) => sum + (right - x + 1) * (bottom - y + 1), 0),
        candidates: variant === 'packed' ? stats.candidates : candidateCount.reduce((a, b) => a + b, 0),
        indexBytes: variant === 'packed' ? indexBuffers(build.result).reduce((sum, b) => sum + b.byteLength, 0) : null,
        heapDelta: after.heapUsed - before.heapUsed, arrayBufferDelta: after.arrayBuffers - before.arrayBuffers,
        rss: after.rss, processMaxRSS: process.resourceUsage().maxRSS * 1024}));
    }
  }
}
