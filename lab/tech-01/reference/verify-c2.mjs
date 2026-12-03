import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { decode, pixelmatch } from './pixels.mjs';

const [directory] = process.argv.slice(2);
const groups = {};
const verified = {};
for (const file of readdirSync(directory).filter(name => /^R[1-4]-.*\.jsonl$/.test(name))) {
  const rows = readFileSync(join(directory, file), 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse);
  const scene = rows.find(row => row.action === 'scene-equivalence');
  if (scene) {
    const key = file.slice(3);
    if (groups[key]) assert.deepEqual(scene.levels, groups[key]);
    else groups[key] = scene.levels;
  }
  let exact = 0;
  let outline = 0;
  for (const row of rows.filter(row => row.ok && row.phase === 'measured')) {
    const pick = row.interaction ?? row.exact ?? row;
    if (!pick.actual) continue;
    assert.deepEqual(pick.actual, pick.expected, file);
    exact++;
    if (['point', 'object', 'module'].includes(pick.actual.type)) {
      assert.deepEqual([pick.graphic.aligned, pick.graphic.visible], [true, true], file);
      assert.ok(pick.edgePixels.filter(count => count > 0).length >= 2, file);
      outline++;
    }
  }
  if (exact) verified[file] = {exact, outline};
}
const raster = {};
const reference = join(directory, 'svg-screens');
for (const file of readdirSync(reference).filter(name => name.endsWith('-series.png'))) {
  const baseline = decode(readFileSync(join(reference, file)));
  const {width, height} = baseline;
  // Omit the top header, which names the backend.
  const crop = image => image.data.subarray(60 * width * 4);
  for (const renderer of ['canvas', 'webgl', 'webgpu']) {
    const source = join(directory, renderer + '-screens', file);
    if (!existsSync(source)) continue;
    const candidate = decode(readFileSync(source));
    assert.deepEqual([candidate.width, candidate.height], [width, height]);
    const differences = pixelmatch(crop(baseline), crop(candidate), null, width, height - 60,
      {threshold: .1, includeAA: false});
    raster[renderer + '/' + file] = {differences, percent: 100 * differences / (width * (height - 60))};
  }
}
console.log(JSON.stringify({scenes: groups, verified, raster}, null, 2));
