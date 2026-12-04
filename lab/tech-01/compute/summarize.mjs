import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {join} from 'node:path';
import {decode} from '../reference/pixels.mjs';

const [out] = process.argv.slice(2);
const files = readdirSync(out);
const read = file => readFileSync(join(out, file));
const records = prefix => files.filter(file => file.startsWith(prefix) && file.endsWith('.jsonl'))
  .flatMap(file => read(file).toString().trim().split('\n').filter(Boolean).map(line => JSON.parse(line)));
const oracle = records('oracle-'), browser = records('browser-');
const percentile = (values, fraction) => values[Math.ceil(values.length * fraction) - 1];
function stats(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  return {n: sorted.length, p50: percentile(sorted, 0.5), p95: percentile(sorted, 0.95), max: sorted.at(-1)};
}
function groups(rows, key, describe) {
  const byKey = Map.groupBy(rows, key);
  return Object.fromEntries([...byKey].map(([key, rows]) => [key, describe(rows)]));
}
function describe(rows, fields) {
  return Object.fromEntries(fields.map(field => [field, stats(rows.map(row => row[field]))]));
}
const sample = rows => rows.filter(row => row.i >= 0);
const clicks = browser.filter(row => row.action === 'input');
for (const {hit, expected} of clicks) assert.deepEqual(hit, expected);
for (const {observed, expected} of browser.filter(row => row.action === 'CONTROL')) {
  assert.equal(observed.length, 100);
  assert.deepEqual(observed, expected);
}
const revealed = browser.filter(row => ['reveal-group', 'reveal-route-detail'].includes(row.action));
const routeCables = Map.groupBy(revealed, row => row.route);
for (const rows of routeCables.values()) {
  for (const {cables} of rows) assert.deepEqual(cables, rows[0].cables);
}
function pixelDelta(left, right) {
  if (!files.includes(left) || !files.includes(right)) return null;
  const a = decode(read(left)), b = decode(read(right));
  assert.equal(a.width, b.width);
  assert.equal(a.height, b.height);
  let different = 0, compared = 0;
  // Common canvas interior, omitting the header and independent controls.
  for (let y = 75; y < a.height - 60; y++) {
    for (let x = 0; x < a.width - 270; x++) {
      const offset = (y * a.width + x) * 4;
      if (a.data.readUInt32LE(offset) !== b.data.readUInt32LE(offset)) different++;
      compared++;
    }
  }
  return {different, compared};
}
const pixels = {};
for (const profile of ['STANDARD', 'LIMITED']) {
  for (const name of ['MEDIUM43', 'FULL', 'OVERVIEW']) {
    pixels[profile + '/' + name + '/M-W'] = pixelDelta(profile + '-M-' + name + '.png', profile + '-W-' + name + '.png');
  }
  for (const mode of ['M', 'W']) {
    pixels[profile + '/' + mode + '/full-compact'] = pixelDelta(profile + '-' + mode + '-FULL.png',
      profile + '-' + mode + '-OVERVIEW.png');
  }
}
const conditions = row => [row.profile, row.name, row.mode, row.action].filter(Boolean).join('/');
const openings = browser.filter(row => row.action === 'open' || row.action.startsWith('reveal-'));
const summary = {
  index: groups(sample(oracle), row => row.name + '/' + row.variant, rows => describe(rows,
    ['entries', 'legacyEntries', 'legacyRouteEntries', 'buildMs', 'searchMs', 'candidates', 'indexBytes',
      'arrayBufferDelta', 'heapDelta', 'rss', 'processMaxRSS'])),
  correctness: {
    oracleProbes: oracle.filter(row => row.wrong === 0 && !row.synthetic).reduce((n, row) => n + row.probes, 0),
    syntheticProbes: oracle.find(row => row.synthetic)?.probes,
    browserPointerProbes: clicks.length, control: browser.filter(row => row.action === 'CONTROL').length * 100,
    routeReveals: groups(revealed, row => row.action, rows => ({probes: rows.length, cables: rows[0].cables.length})),
    pixels,
  },
  opening: groups(openings, conditions, rows => ({
    warmups: rows.filter(row => row.i < 0).length,
    samples: sample(rows).length,
    first: describe(rows.slice(0, 1), ['workerReady', 'wall']),
    timing: describe(sample(rows), ['wall', 'routeDetailWall', 'fetch', 'workerReady', 'send', 'receiveAndClone', 'prepareWall', 'parse',
      'normalize', 'layout', 'routing', 'visibility', 'index', 'applyAndDraw']),
    observedAllTrials: describe(rows, ['wall', 'workingSet', 'heap', 'entries', 'indexBytes', 'inputBytes']),
    longTasks: stats(rows.flatMap(row => (row.tasks ?? []).map(task => task.duration))),
  })),
  input: groups(sample(clicks), conditions, rows => describe(rows, ['wall', 'entry', 'query', 'candidates'])),
  independent: groups(sample(browser.filter(row => row.control || row.action === 'idle')), conditions, rows => {
    const controls = rows.map(row => row.control ?? row);
    return {...describe(controls, ['wall', 'delay']), correct: controls.every(control => control.correct),
      beforeReady: rows.filter(row => row.control?.painted < row.ready).length};
  }),
  gates: browser.filter(row => ['cutoff', 'failure', 'page-error'].includes(row.action)),
  races: browser.filter(row => ['cancel', 'stale'].includes(row.action)),
  motion: groups(browser.filter(row => row.action === 'motion'), conditions, ([row]) => ({
    samples: row.samples.length, raf: stats(row.samples.slice(1).map((sample, i) => sample.at - row.samples[i].at)),
    draw: stats(row.samples.map(sample => sample.draw)), tasks: stats(row.tasks.map(task => task.duration)),
  })),
};
console.log(JSON.stringify(summary, null, 2));
