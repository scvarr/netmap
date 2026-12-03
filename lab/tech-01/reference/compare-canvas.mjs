import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { decode, pixelmatch } from './pixels.mjs';

const [results = 'lab/tech-01/results/LAB-03B', baseline = 'lab/tech-01/results/LAB-03A/REV-01'] = process.argv.slice(2);
const json = (directory, file) => JSON.parse(readFileSync(join(directory, file)));
for (const artifact of ['oracle.json', 'passports.json']) {
  assert.deepEqual(json(results, artifact), json(baseline, artifact));
}
const files = readdirSync(results).filter(file => /^R1-.*-series\.jsonl$/.test(file));
assert.equal(files.length, 5);
const rows = file => readFileSync(join(results, file), 'utf8').trim().split(/\r?\n/).map(line => JSON.parse(line));
const counts = {};
function verify(renderer, cell, kind, expected) {
  const file = `${renderer}-${cell}-${kind}.jsonl`;
  const records = rows(file);
  assert.ok(records.every(row => row.ok !== false), file);
  for (const record of records) {
    const pick = record.interaction ?? record.exact ?? record;
    if (!pick.actual || !('expected' in pick)) continue;
    // The Cable probe has its canonical reference directly in expected.
    if (record.action === 'shared-route-cable') assert.deepEqual(pick.actual, {type: 'cable', ref: pick.expected});
    else assert.deepEqual(pick.actual, pick.expected);
    if (['object', 'point', 'module'].includes(pick.actual.type)) {
      assert.deepEqual([pick.graphic.aligned, pick.graphic.visible], [true, true]);
      assert.ok(pick.edgePixels.filter(count => count > 0).length >= 2, file);
    }
  }
  counts[file] = Object.fromEntries(Object.entries(expected).map(([action, [warmup, phase, n]]) => {
    const trials = records.filter(record => record.action === action);
    assert.equal(trials.filter(row => row.phase === 'warmup').length, warmup, file + ' ' + action);
    assert.equal(trials.filter(row => row.phase === phase).length, n, file + ' ' + action);
    return [action, {warmup, [phase]: n}];
  }));
}
for (const renderer of ['R1', 'R2']) {
  for (const cell of ['SMALL-DEV', 'MEDIUM-DEV', 'PORT_HEAVY-DEV', 'MEDIUM-STANDARD-EMU', 'PORT_HEAVY-LIMITED-EMU']) {
    verify(renderer, cell, 'series', {'readiness-A': [5, 'measured', 50], 'readiness-B': [5, 'measured', 50],
      'exact-input': [5, 'measured', 100]});
    verify(renderer, cell, 'cold', {cold: [0, 'cold', 5]});
  }
  for (const cell of ['AB-DEV', 'AB-STANDARD-EMU']) {
    verify(renderer, cell, 'control', {'control-exact': [5, 'measured', 100], 'membership-portal': [0, 'probe', 3],
      'face-reveal-miss-stale': [0, 'probe', 1], 'shared-route-cable': [0, 'probe', 1], 'channel-two': [0, 'probe', 1]});
  }
  for (const cell of ['SMALL-DEV', 'MEDIUM-DEV', 'MEDIUM-STANDARD-EMU', 'MEDIUM-LIMITED-EMU']) {
    verify(renderer, cell, 'motion', {'pan-zoom-30s': [0, 'measured', 3]});
  }
  verify(renderer, 'MEDIUM-DEV', 'controls', Object.fromEntries(['idle', 'motion', 'rebuild'].map(arm =>
    ['independent-' + arm, [5, 'measured', 50]])));
}
const scenes = Object.fromEntries(files.map(file => {
  const scene = renderer => rows(renderer + file.slice(2)).find(row => row.action === 'scene-equivalence').levels;
  const svg = scene('R1');
  assert.deepEqual(scene('R2'), svg);
  return [file.slice(3, -13), svg];
}));
const raster = {};
for (const file of readdirSync(join(results, 'svg-screens')).filter(file => /(?:lod-[012]|selected-port|selected-channel|selected-hidden-overview|cable)\.png$/.test(file))) {
  const images = ['svg-screens', 'canvas-screens'].map(dir => decode(readFileSync(join(results, dir, file))));
  const [svg, canvas] = images;
  const {width, height} = svg;
  assert.deepEqual([canvas.width, canvas.height], [width, height]);
  // Whole-page CONTROL screenshots include the renderer name in the header.
  const firstRow = file.includes('-lod-') ? 0 : 100;
  const [a, b] = images.map(image => image.data.subarray(firstRow * width * 4));
  const rows = height - firstRow;
  const mismatches = pixelmatch(a, b, null, width, rows, {threshold: .1, includeAA: false});
  const withAntialias = pixelmatch(a, b, null, width, rows, {threshold: .1, includeAA: true});
  raster[file] = {width, rows, firstRow, mismatches, withAntialias,
    mismatchPercent: 100 * mismatches / (width * rows)};
}
assert.equal(Object.keys(raster).length, 17);
console.log(JSON.stringify({acceptedPassportsAndOracle: true, scenes, raster, counts}, null, 2));
