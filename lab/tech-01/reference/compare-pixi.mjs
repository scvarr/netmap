import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { decode, pixelmatch } from './pixels.mjs';

const [results = 'lab/tech-01/results/LAB-03C1', baseline = 'lab/tech-01/results/LAB-03B'] = process.argv.slice(2);
const bytes = (directory, file) => readFileSync(join(directory, file));
const rows = (directory, file) => bytes(directory, file).toString().trim().split(/\r?\n/).map(line => JSON.parse(line));
for (const file of ['passports.json', 'oracle.json']) assert.deepEqual(bytes(results, file), bytes(baseline, file), file);

const counts = {}, scenes = {}, controlPanes = {}, raster = {}, backends = {};
function verify(renderer, cell, kind, expected) {
  const file = `${renderer}-${cell}-${kind}.jsonl`;
  const records = rows(results, file);
  assert.ok(records.every(row => row.ok !== false), file);
  if (['series', 'motion', 'controls'].includes(kind)) {
    const active = records.find(row => row.action === 'graphics-context');
    assert.equal(active?.attributes?.backend, renderer === 'R3' ? 'WebGL2' : 'WebGPU', file);
  }
  const verifyPick = (pick, action) => {
    if (!('expected' in pick)) return;
    if (action === 'shared-route-cable') assert.deepEqual(pick.actual, {type: 'cable', ref: pick.expected});
    else assert.deepEqual(pick.actual, pick.expected);
    if (['object', 'point', 'module'].includes(pick.actual.type)) {
      assert.deepEqual([pick.graphic.aligned, pick.graphic.visible], [true, true]);
      assert.ok(pick.edgePixels.filter(count => count > 0).length >= 2, file);
    }
  };
  records.forEach(record => verifyPick(record.interaction ?? record.exact ?? record, record.action));
  counts[file] = Object.fromEntries(Object.entries(expected).map(([action, [warmup, phase, n]]) => {
    const trials = records.filter(record => record.action === action);
    assert.equal(trials.filter(row => row.phase === 'warmup').length, warmup, file + ' ' + action);
    assert.equal(trials.filter(row => row.phase === phase).length, n, file + ' ' + action);
    assert.equal(trials.length, warmup + n, file + ' ' + action);
    return [action, {warmup, [phase]: n}];
  }));
  return records;
}

for (const [renderer, directory, backend] of [['R3', 'webgl-screens', 'WebGL2'], ['R4', 'webgpu-screens', 'WebGPU']]) {
  const available = {};
  for (const profile of ['DEV', 'STANDARD-EMU', 'LIMITED-EMU']) {
    const probe = rows(results, `${renderer}-MEDIUM-${profile}-backend.jsonl`).find(row => row.action === 'backend');
    assert.ok(probe);
    backends[`${renderer}-${profile}`] = probe.available ? probe.attributes : {availability: 'N/A', error: probe.error};
    available[profile] = probe.available;
    if (probe.available) {
      assert.equal(probe.attributes.backend, backend);
      assert.ok(probe.anchorPixels > 0 && probe.firstGraphicWallMs > 0);
      assert.equal(probe.workers, 0);
    }
  }
  assert.equal(available['LIMITED-EMU'], false);
  for (const [name, profile] of [['SMALL', 'DEV'], ['MEDIUM', 'DEV'], ['PORT_HEAVY', 'DEV'], ['MEDIUM', 'STANDARD-EMU']]) {
    if (!available[profile]) continue;
    const cell = `${name}-${profile}`;
    const series = verify(renderer, cell, 'series', {
      'readiness-A': [5, 'measured', 50], 'readiness-B': [5, 'measured', 50], 'exact-input': [5, 'measured', 100],
    });
    verify(renderer, cell, 'cold', {cold: [0, 'cold', 5]});
    const levels = series.find(row => row.action === 'scene-equivalence').levels;
    const reference = rows(baseline, `R1-${cell}-series.jsonl`).find(row => row.action === 'scene-equivalence').levels;
    assert.deepEqual(levels, reference, `${renderer} ${cell}`);
    scenes[`${renderer}-${cell}`] = levels;
    if (name !== 'PORT_HEAVY') {
      verify(renderer, cell, 'motion', {'pan-zoom-30s': [0, 'measured', 3]});
    }
  }
  for (const profile of ['DEV', 'STANDARD-EMU']) {
    if (!available[profile]) continue;
    const records = verify(renderer, `AB-${profile}`, 'control', {
      'control-exact': [5, 'measured', 100], 'membership-portal': [0, 'probe', 3],
      'face-reveal-miss-stale': [0, 'probe', 1], 'shared-route-cable': [0, 'probe', 1],
      'channel-two': [0, 'probe', 1],
    });
    const pane = entries => entries.find(row => row.action === 'face-reveal-miss-stale').hiddenFace.pane;
    const bounds = pane(records);
    for (const reference of ['R1', 'R2']) {
      assert.deepEqual(bounds, pane(rows(baseline, `${reference}-AB-${profile}-control.jsonl`)));
    }
    controlPanes[`${renderer}-${profile}`] = bounds;
  }
  if (available.DEV) verify(renderer, 'MEDIUM-DEV', 'controls', Object.fromEntries(['idle', 'motion', 'rebuild'].map(arm =>
    ['independent-' + arm, [5, 'measured', 50]])));
  if (!available.DEV && !available['STANDARD-EMU']) continue;
  const files = readdirSync(join(baseline, 'svg-screens')).filter(file => {
    const profile = file.includes('-STANDARD-EMU-') ? 'STANDARD-EMU' : 'DEV';
    return available[profile] && /(?:lod-[012]|selected-port|selected-channel|selected-hidden-overview|cable)\.png$/.test(file);
  });
  for (const file of files) {
    const candidate = decode(bytes(results, join(directory, file)));
    const {width, height} = candidate;
    const firstRow = file.includes('-lod-') ? 0 : 100;
    const rows = height - firstRow;
    raster[`${renderer}/${file}`] = Object.fromEntries(['svg-screens', 'canvas-screens'].map(reference => {
      const image = decode(bytes(baseline, join(reference, file)));
      assert.deepEqual([image.width, image.height], [width, height]);
      const [a, b] = [image, candidate].map(pic => pic.data.subarray(firstRow * width * 4));
      const mismatches = pixelmatch(a, b, null, width, rows, {threshold: .1, includeAA: false});
      const withAntialias = pixelmatch(a, b, null, width, rows, {threshold: .1, includeAA: true});
      return [reference, {width, rows, firstRow, mismatches, withAntialias, mismatchPercent: 100 * mismatches / (width * rows)}];
    }));
  }
}
console.log(JSON.stringify({acceptedPassportsAndOracle: true, backends, counts, scenes, controlPanes, raster}, null, 2));
