import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { setTimeout as pause } from 'node:timers/promises';
import { decode, matchingPixels } from './pixels.mjs';
const require = createRequire(new URL('../../../frontend/package.json', import.meta.url));
const { chromium } = require('@playwright/test');

const [name, profile = 'DEV', kind = 'series', results, renderer = 'R1'] = process.argv.slice(2);
assert.ok(results && ['R1', 'R2', 'R3', 'R4'].includes(renderer));
const url = 'http://127.0.0.1:15101/lab-reference/';
const oracle = JSON.parse(readFileSync(join(results, 'oracle.json'), 'utf8'));
const passports = JSON.parse(readFileSync(join(results, 'passports.json'), 'utf8'));
const output = join(results, `${renderer}-${name}-${profile}-${kind}.jsonl`);
const c2 = process.env.LAB_C2 === '1';
const fallback = process.env.LAB_FALLBACK;
const location = url + '?manual&renderer=' + renderer + (c2 ? '&c2' : '') +
  (fallback ? '&fallback=' + fallback : '');
writeFileSync(output, '', {flag: 'wx'});
const width = Number(process.env.LAB_VIEWPORT_WIDTH ?? 1920), height = Number(process.env.LAB_VIEWPORT_HEIGHT ?? 1080);
const args = profile === 'LIMITED-EMU' ? ['--disable-gpu'] : [];
const launch = () => chromium.launch({headless: false, args});
const emit = row => appendFileSync(output, JSON.stringify({sceneVersion: oracle.sceneVersion, name, profile, kind, ...row}) + '\n');
let browser;
async function pageFor(browser) {
  const page = await browser.newPage({viewport: {width, height}, deviceScaleFactor: 1, locale: 'ru-RU'});
  const cdp = await page.context().newCDPSession(page);
  if (profile !== 'DEV') await cdp.send('Emulation.setCPUThrottlingRate', {rate: 4});
  await cdp.send('Performance.enable', {timeDomain: 'timeTicks'});
  await page.addInitScript(() => {
    window.labPointerEntry = null;
    window.addEventListener('pointerup', e => {
      if (e.target.closest('#map')) window.labPointerEntry = {eventAt: e.timeStamp, entryAt: performance.now()};
    }, true);
  });
  return {page, cdp};
}
const state = page => page.evaluate(() => window.lab.state());
async function load(page, area, mode = 'B') {
  const opening = page.evaluate(({area, mode}) => window.lab.load(area, mode,
    mode === 'A' ? window.labPrepared : undefined), {area, mode});
  if (area !== 'LARGE_OVERVIEW') return opening;
  const controller = new AbortController();
  try {
    return await Promise.race([opening, pause(30000, undefined, {signal: controller.signal}).then(() => {
      throw Error('LARGE OVERVIEW did not finish opening within 30 s');
    })]);
  } finally {
    controller.abort();
  }
}
const selection = page => page.evaluate(() => window.lab.state().selected);
const canonical = (entity_type, entity_id) => ({ref_type: 'CANONICAL_FACT', entity_type, entity_id});
const point = (id, member = 1) => ({type: 'point', ref: canonical('ConnectionPoint', id), member});
const outlined = expected => ['point', 'object', 'module'].includes(expected?.type);

function selectionState(page) {
  return page.evaluate(() => {
    const {selected, pointerApplied, camera} = window.lab.state();
    const {overlay, primitives} = window.lab.graphics();
    const pane = document.querySelector('#map').getBoundingClientRect().toJSON();
    const shape = overlay && primitives.find(shape => shape.id === overlay.target);
    return {selected, pointerApplied, entry: window.labPointerEntry, overlay, shape, camera, pane,
      hiddenContext: document.querySelector('#selection-context').value};
  });
}

async function observeSelection(page, observed) {
  observed ??= await selectionState(page);
  const {overlay, shape, camera, pane} = observed;
  const orange = [177, 55, 0];
  if (!overlay) {
    const png = decode(await page.locator('#map').screenshot());
    assert.equal(matchingPixels(png, orange), 0);
    return {...observed, graphic: null};
  }
  const left = pane.x + camera.x + overlay.x * camera.scale;
  const top = pane.y + camera.y + overlay.y * camera.scale;
  const right = left + overlay.w * camera.scale;
  const bottom = top + overlay.h * camera.scale;
  const x = Math.max(0, Math.ceil(pane.left), Math.floor(left - 3));
  const y = Math.max(0, Math.ceil(pane.top), Math.floor(top - 3));
  const width = Math.min(page.viewportSize().width, Math.floor(pane.right), Math.ceil(right + 3)) - x;
  const height = Math.min(page.viewportSize().height, Math.floor(pane.bottom), Math.ceil(bottom + 3)) - y;
  const image = decode(await page.screenshot({clip: {x, y, width, height}}));
  const midX = (left + right) / 2, midY = (top + bottom) / 2;
  const edgePixels = [[midX, top], [midX, bottom], [left, midY], [right, midY]].map(([px, py]) =>
    matchingPixels(image, orange, Math.max(0, Math.floor(px - x - 2)), Math.max(0, Math.floor(py - y - 2)), 5, 5));
  const graphic = {target: overlay.target, aligned: Boolean(shape) && ['x', 'y', 'w', 'h'].every(key => shape[key] === overlay[key]),
    visible: edgePixels.filter(count => count > 0).length >= 2};
  return {...observed, graphic, edgePixels};
}

function assertGraphic(graphic, target) {
  assert.deepEqual(graphic, target ? {target, aligned: true, visible: true} : null);
}

async function coordinates(page, id, type = 'box') {
  return page.evaluate(({id, type}) => {
    const shape = window.lab.graphics().primitives.find(shape => shape.id === id);
    if (!shape) throw Error('Shape not found: ' + id);
    let wx = shape.x + shape.w * (type === 'body' ? .85 : .5);
    let wy = shape.y + shape.h * (type === 'board' || type === 'body' ? .25 : .5);
    if (type === 'line') {
      const lengths = shape.points.slice(1).map(([x, y], i) => Math.hypot(x - shape.points[i][0], y - shape.points[i][1]));
      let remaining = lengths.reduce((sum, length) => sum + length, 0) * .57;
      const i = lengths.findIndex(length => {
        if (remaining <= length && length > 0) return true;
        remaining -= length;
        return false;
      });
      const [ax, ay] = shape.points[i], [bx, by] = shape.points[i + 1];
      wx = ax + (bx - ax) * remaining / lengths[i];
      wy = ay + (by - ay) * remaining / lengths[i];
    }
    const rect = document.querySelector('#map').getBoundingClientRect();
    const camera = window.lab.state().camera;
    const x = rect.x + camera.x + wx * camera.scale, y = rect.y + camera.y + wy * camera.scale;
    if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) throw Error('Shape outside viewport: ' + id);
    return {x, y};
  }, {id, type});
}

async function pick(page, id, expected, type = 'box') {
  const {x, y} = await coordinates(page, id, type);
  const started = performance.now();
  await page.mouse.click(x, y);
  const observed = await selectionState(page);
  const wallMs = performance.now() - started;
  const {selected: actual, graphic, entry, pointerApplied, edgePixels} = await observeSelection(page, observed);
  const verifiedMs = performance.now() - started;
  assert.deepEqual(actual, expected);
  assertGraphic(graphic, outlined(expected) ? id : null);
  assert.equal(pointerApplied?.eventAt, entry?.eventAt);
  assert.ok(pointerApplied?.appliedAt >= entry?.entryAt);
  return {expected, actual, graphic, edgePixels, wallMs, verifiedMs, pointer: {
    eventToCaptureMs: entry.entryAt - entry.eventAt,
    eventToAppliedMs: pointerApplied.appliedAt - entry.eventAt,
    eventToSubmissionMs: pointerApplied.submittedAt - entry.eventAt,
  }};
}

async function zoomTo(page, zoom) {
  const anchor = await page.locator('#map').boundingBox();
  await page.evaluate(({anchor, zoom}) => {
    const scale = window.lab.state().camera.zoom;
    document.querySelector('#map').dispatchEvent(new WheelEvent('wheel', {clientX: anchor.x, clientY: anchor.y,
      deltaY: Math.log(scale / zoom) / .002, cancelable: true}));
  }, {anchor, zoom});
}

async function lodSnapshot(page, level) {
  await zoomTo(page, [1, 1.5, 2.2][level]);
  return page.evaluate(() => {
    const {primitives} = window.lab.graphics();
    const counts = {};
    for (const {kind} of primitives) {
      counts[kind] = (counts[kind] ?? 0) + 1;
    }
    const state = window.lab.state();
    return {level: state.level, membership: state.membership, bounds: state.camera, counts,
      visibleJson: JSON.stringify(primitives)};
  });
}
async function trial(action, index, phase, fn, expected) {
  try {
    emit({action, index, phase, ok: true, ...await fn()});
    return true;
  } catch (error) {
    emit({action, index, phase, ok: false, expected, error: String(error)});
    return false;
  }
}
async function repeat(action, count, fn, stop) {
  let failures = 0;
  for (let i = 0; i < count + 5; i++) {
    let observation;
    if (!await trial(action, i, i < 5 ? 'warmup' : 'measured', async () => {
      observation = await fn(i);
      return observation;
    })) failures++;
    if (observation && stop?.(observation)) {
      emit({action: 'budget-cutoff', series: action, lastIndex: i, structureBudgetMs: 3000, overBudget: 2});
      throw Error(`Trial cutoff: ${action} exceeded the structural opening budget twice`);
    }
    if (failures === 2) throw Error(`Trial cutoff: ${action}`);
  }
  assert.equal(failures, 0, action);
}
async function metrics(cdp) {
  return Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(({name, value}) => [name, value]));
}
async function independent(page, i, arm) {
  const query = String(i % 10);
  const start = performance.now();
  await page.fill('#filter', query);
  const rows = await page.locator('td').allTextContents();
  assert.ok(rows.length && rows.every(row => row.includes(query)));
  const filterMs = performance.now() - start;
  const beforeForm = performance.now();
  await page.fill('#note', query);
  await page.press('#note', 'Enter');
  assert.equal(await page.locator('#saved').textContent(), query);
  const formMs = performance.now() - beforeForm;
  const beforeArea = performance.now();
  const area = i % 2 ? 'MEDIUM' : 'SMALL';
  const committed = await page.evaluate(() => window.lab.state().committed);
  await page.selectOption('#area', area);
  await page.waitForFunction(({area, committed}) => {
    const state = window.lab.state();
    return state.area === area && state.committed > committed;
  }, {area, committed});
  assert.deepEqual((await state(page)).membership, passports[area].members);
  return {arm, filterMs, formMs, areaMs: performance.now() - beforeArea, rows: rows.length};
}

async function controls(page) {
  const pane = await page.locator('#map').boundingBox();
  for (const arm of ['idle', 'motion', 'rebuild']) {
    const before = await state(page);
    if (arm === 'motion') {
      await page.evaluate(pane => {
        const svg = document.querySelector('#map');
        let direction = 1;
        window.labMotionTimer = setInterval(() => {
          svg.dispatchEvent(new WheelEvent('wheel', {clientX: pane.x + 45, clientY: pane.y + pane.height * .36,
            deltaY: 35 * direction, cancelable: true}));
          direction *= -1;
        }, 12);
      }, pane);
    }
    await repeat('independent-' + arm, 50, async i => {
      if (arm === 'rebuild') {
        // The extra request runs to completion on the main thread.
        await page.evaluate(async () => {
          window.labExtraRaw ??= await (await fetch('./data/MEDIUM-B.json')).text();
          window.labRebuild = new Promise((resolve, reject) => {
            setTimeout(() => window.lab.load('MEDIUM', 'B', window.labExtraRaw).then(resolve, reject), 0);
          });
        });
      }
      const result = await independent(page, i, arm);
      if (arm === 'rebuild') {
        const rebuild = await page.evaluate(() => window.labRebuild);
        assert.ok(!rebuild.stale);
        result.rebuild = rebuild;
      }
      return result;
    });
    if (arm === 'motion') await page.evaluate(() => clearInterval(window.labMotionTimer));
    const after = await state(page);
    emit({action: 'independent-counters', arm, layouts: after.layoutCount - before.layoutCount,
      routes: after.routingCount - before.routingCount, camera: after.cameraChanges - before.cameraChanges,
      longTasks: after.tasks.slice(before.tasks.length)});
  }
}

async function trace(page, cdp) {
  const names = new Set(['RunTask', 'FunctionCall', 'EvaluateScript', 'V8.CompileCode', 'Layout',
    'UpdateLayoutTree', 'PrePaint', 'Paint', 'RasterTask', 'CompositeLayers', 'EventDispatch', 'ParseHTML']);
  const events = [];
  cdp.on('Tracing.dataCollected', ({value}) => {
    for (const {name, ph, ts, dur, pid, tid} of value) {
      if (names.has(name) && ph === 'X') events.push({name, ts, dur, pid, tid});
    }
  });
  await cdp.send('Tracing.start', {categories: 'devtools.timeline,disabled-by-default-devtools.timeline', transferMode: 'ReportEvents'});
  try {
    await load(page, name);
    const {x, y} = await page.locator('#map').boundingBox();
    await page.mouse.move(x + 45, y + 100);
    await page.mouse.down();
    await page.mouse.move(x + 80, y + 120, {steps: 8});
    await page.mouse.up();
    await page.mouse.wheel(0, -35);
    await pick(page, ...arrivalTarget());
  } finally {
    const complete = new Promise(resolve => cdp.once('Tracing.tracingComplete', resolve));
    await cdp.send('Tracing.end');
    await complete;
    writeFileSync(join(results, `trace-${renderer}-${name}-${profile}.json.gz`), gzipSync(JSON.stringify(events)));
    emit({action: 'trace', events: events.length, names: [...new Set(events.map(e => e.name))]});
  }
}

async function memory(browser) {
  const cdp = await browser.newBrowserCDPSession();
  try {
    const {processInfo} = await cdp.send('SystemInfo.getProcessInfo');
    const ids = processInfo.map(p => p.id).filter(Number.isSafeInteger);
    if (!ids.length || process.platform !== 'win32') return null;
    const command = `Get-Process -Id ${ids.join(',')} -ErrorAction SilentlyContinue | Select-Object Id,WorkingSet64,PrivateMemorySize64 | ConvertTo-Json -Compress`;
    const memory = JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-Command', command],
      {encoding: 'utf8', windowsHide: true, timeout: 5000}));
    return [memory].flat().map(process => {
      const {type, cpuTime} = processInfo.find(p => p.id === process.Id);
      return {...process, type, cpuTime};
    });
  } catch (error) {
    emit({action: 'memory-error', error: String(error)});
    return null;
  } finally {
    await cdp.detach();
  }
}

async function gpuMemoryPoint(sys) {
  if (process.platform !== 'win32') return null;
  const {processInfo} = await sys.send('SystemInfo.getProcessInfo');
  const pids = processInfo.map(process => process.id).filter(Number.isSafeInteger);
  if (!pids.length) return null;
  const command = `$ids = @(${pids.join(',')}); ` +
    'Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUProcessMemory | ' +
    "Where-Object { $_.Name -match '^pid_(\\d+)_' -and [int]$Matches[1] -in $ids } | " +
    'Select-Object Name,DedicatedUsage,SharedUsage | ConvertTo-Json -Compress';
  try {
    const raw = execFileSync('powershell.exe', ['-NoProfile', '-Command', command],
      {encoding: 'utf8', windowsHide: true, timeout: 10000}).trim();
    return raw ? [JSON.parse(raw)].flat() : null;
  } catch (error) {
    emit({action: 'gpu-memory-error', error: String(error)});
    return null;
  }
}

async function runMotion(page, cdp, sys) {
  const pane = await page.locator('#map').boundingBox();
  const lodMotion = kind === 'lod-motion' || name === 'LARGE_OVERVIEW';
  for (let i = 0; i < 3; i++) {
    assert.ok(await trial('pan-zoom-30s', i, 'measured', async () => {
      const {processInfo: processesBefore} = await sys.send('SystemInfo.getProcessInfo');
      const before = await state(page), cpuBefore = await metrics(cdp);
      await page.evaluate(() => {
        window.motion = {frames: [], start: performance.now()};
        const sample = now => {
          window.motion.frames.push(now);
          if (now - window.motion.start < 30000) requestAnimationFrame(sample);
        };
        requestAnimationFrame(sample);
      });
      const start = performance.now();
      const x = pane.x + 45, y = pane.y + pane.height * .36;
      let cycles = 0;
      const cadenceMs = lodMotion ? 150 : 500;
      const scheduledCycles = 30000 / cadenceMs;
      const dispatchLagMs = [];
      for (let slot = 0; slot < scheduledCycles; slot++) {
        const scheduled = start + slot * cadenceMs;
        const delay = scheduled - performance.now();
        if (delay > 0) await pause(delay);
        const lag = performance.now() - scheduled;
        if (lag >= cadenceMs) continue;
        dispatchLagMs.push(lag);
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + 35, y + 20, {steps: 8});
        await page.mouse.move(x, y, {steps: 8});
        await page.mouse.up();
        if (lodMotion) {
          const zoom = [1, 1.5, 2.2, 1.5][slot % 4];
          await zoomTo(page, zoom);
        } else {
          await page.mouse.wheel(0, 35);
          await page.mouse.wheel(0, -35);
        }
        cycles++;
      }
      await pause(Math.max(0, start + 30000 - performance.now()));
      const after = await state(page), cpuAfter = await metrics(cdp);
      const {processInfo: processesAfter} = await sys.send('SystemInfo.getProcessInfo');
      assert.ok(after.cameraChanges > before.cameraChanges);
      assert.equal(after.layoutCount, before.layoutCount);
      assert.equal(after.routingCount, before.routingCount);
      assert.deepEqual(after.selected, before.selected);
      return {cycles, scheduledCycles, cadenceMs, dispatchLagMs, elapsedMs: performance.now() - start,
        cameraChanges: after.cameraChanges - before.cameraChanges, camera: after.camera,
        motionSubmission: {count: after.motionSubmission.count - before.motionSubmission.count,
          ms: after.motionSubmission.ms - before.motionSubmission.ms},
        layoutRecalculations: after.layoutCount - before.layoutCount, routingRecalculations: after.routingCount - before.routingCount,
        motion: await page.evaluate(() => window.motion), longTasks: after.tasks.slice(before.tasks.length),
        lodUpdates: after.lodUpdates - before.lodUpdates,
        lodTiming: after.lodTiming.slice(before.lodTiming.length),
        presentedFrames: null, metricsBefore: cpuBefore, metricsAfter: cpuAfter, processesBefore, processesAfter};
    }));
  }
}
async function screenshot(page, suffix) {
  const folder = join(results, ({R1: 'svg', R2: 'canvas', R3: 'webgl', R4: 'webgpu'})[renderer] + '-screens');
  mkdirSync(folder, {recursive: true});
  const tag = kind === 'fallback' ? '-fallback' : '';
  const path = join(folder, `${name}-${profile}-${width}x${height}${tag}-${suffix}.png`);
  if (suffix.startsWith('lod-')) await page.locator('#map').screenshot({path});
  else await page.screenshot({path});
}
async function control(page) {
  const expectedFor = id => id === oracle.board ? {type: 'module', ref: canonical('ModuleInstallation', id)} : point(id);
  await load(page, 'AB');
  const ids = [oracle.dense, oracle.optic, oracle.board, ...oracle.p01];
  await repeat('control-exact', 100, i => {
    const id = ids[i % ids.length];
    return pick(page, id, expectedFor(id), id === oracle.board ? 'board' : 'box');
  });
  for (const name of ['AB', 'ABC', 'ABCD']) {
    assert.equal(await trial('membership-portal', 0, 'probe', async () => {
      await page.selectOption('#area', name);
      await page.waitForFunction(name => window.lab.state().area === name, name);
      const m = oracle.maps[name];
      const result = await pick(page, m.portal, {type: 'continuation', local: canonical('ConnectionPoint', m.local),
        remote: canonical('ConnectionPoint', m.remote), remoteObject: canonical('PhysicalObject', m.remoteObject),
        cable: m.cable, connection: m.connection, connectionMember: m.connectionMember});
      assert.deepEqual((await state(page)).membership, m.members);
      await screenshot(page, name);
      return result;
    }), true);
  }
  assert.equal(await trial('face-reveal-miss-stale', 0, 'probe', async () => {
    await load(page, 'AB');
    await pick(page, oracle.dense, point(oracle.dense));
    const position = await coordinates(page, oracle.dense);
    await screenshot(page, 'selected-port');
    await page.click('#rear');
    const hiddenFace = await observeSelection(page);
    assert.deepEqual(hiddenFace.selected, point(oracle.dense));
    assertGraphic(hiddenFace.graphic, null);
    assert.ok(hiddenFace.hiddenContext);
    assert.ok(await page.evaluate(id => !window.lab.graphics().primitives.some(shape => shape.id === id), oracle.dense));
    await page.click('#reveal');
    assertGraphic((await observeSelection(page)).graphic, oracle.dense);
    await page.click('#rear');
    await page.mouse.click(position.x, position.y);
    const body = await observeSelection(page);
    assert.equal(body.selected?.type, 'object');
    assertGraphic(body.graphic, `l1-physical-object:${body.selected.ref.entity_id}`);
    await page.click('#reveal');
    await pick(page, oracle.dense, point(oracle.dense));
    await page.click('#zoom-out');
    assert.deepEqual(await selection(page), point(oracle.dense));
    assert.equal((await state(page)).level, 1);
    assertGraphic((await observeSelection(page)).graphic, oracle.dense);
    await zoomTo(page, 1);
    assert.equal((await state(page)).level, 0);
    const hiddenLod = await observeSelection(page);
    assert.deepEqual(hiddenLod.selected, point(oracle.dense));
    assertGraphic(hiddenLod.graphic, null);
    assert.ok(hiddenLod.hiddenContext);
    await screenshot(page, 'selected-hidden-overview');
    await page.click('#reset');
    assertGraphic((await observeSelection(page)).graphic, oracle.dense);
    const pane = await page.locator('#map').boundingBox();
    await page.mouse.move(8, pane.y + 8);
    await page.mouse.down();
    await page.mouse.move(24, pane.y + 20);
    await page.mouse.up();
    assert.deepEqual(await selection(page), point(oracle.dense));
    assertGraphic((await observeSelection(page)).graphic, oracle.dense);
    await page.mouse.click(pane.x + 5, Math.min(height - 5, pane.y + pane.height - 5));
    assert.equal(await selection(page), null);
    const result = await page.evaluate(async () => {
      let release;
      const previous = window.lab.load('AB', 'B', new Promise(resolve => { release = resolve; }));
      await window.lab.load('ABC');
      release('');
      return previous;
    });
    assert.deepEqual(result, {stale: true});
    assert.equal((await state(page)).area, 'ABC');
    return {result, hiddenFace, hiddenLod};
  }), true);

  assert.equal(await trial('shared-route-cable', 0, 'probe', async () => {
    await load(page, 'PORT_HEAVY');
    const {id, candidates, exact} = oracle.bundle;
    await pick(page, id, {type: 'route', cables: candidates}, 'line');
    assert.equal(await page.locator('#choices button').count(), candidates.length);
    await page.locator(`[data-cable="${exact.entity_id}"]`).click();
    assert.deepEqual(await selection(page), {type: 'cable', ref: exact});
    const lines = await page.evaluate(() => window.lab.graphics().primitives.filter(shape => shape.kind === 'cable').map(shape => shape.id));
    assert.ok(lines.length > 0);
    const {x, y} = await coordinates(page, lines[0], 'line');
    const image = decode(await page.screenshot({clip: {x: Math.floor(x) - 2, y: Math.floor(y) - 2, width: 5, height: 5}}));
    assert.ok(matchingPixels(image, [164, 43, 32]) > 0);
    await screenshot(page, 'cable');
    return {expected: exact, actual: await selection(page), lines};
  }), true);

  assert.equal(await trial('channel-two', 0, 'probe', async () => {
    await load(page, name === 'MEDIUM' && kind === 'seed-control' ? 'MEDIUM' : 'SMALL');
    const channel = name === 'MEDIUM' && kind === 'seed-control' ? oracle.readiness.MEDIUM.channel : oracle.channel;
    await zoomTo(page, 1.5);
    const {x, y} = await coordinates(page, channel);
    await page.mouse.move(x, y);
    await page.mouse.wheel(0, -180);
    await page.waitForFunction(() => window.lab.state().level === 2);
    const exact = await pick(page, channel + ':2', point(channel, 2));
    await screenshot(page, 'selected-channel');
    await zoomTo(page, 1.5);
    const hidden = await observeSelection(page);
    assert.deepEqual(hidden.selected, point(channel, 2));
    assertGraphic(hidden.graphic, null);
    assert.ok(hidden.hiddenContext);
    await zoomTo(page, 2.2);
    assertGraphic((await observeSelection(page)).graphic, channel + ':2');
    return {exact, hidden};
  }), true);
}

async function lifecycle(page, cdp, sys) {
  async function sample(cycle, phase) {
    emit({action: 'lifecycle', cycle, phase, processes: await memory(browser),
      heap: (await cdp.send('Runtime.getHeapUsage')).usedSize, gpu: await gpuMemoryPoint(sys), swap: null,
      resources: await page.evaluate(() => window.lab.resources()),
      domCounters: await cdp.send('Memory.getDOMCounters')});
  }
  async function use() {
    await load(page, name, name === 'LARGE_OVERVIEW' ? 'A' : 'B');
    await pick(page, ...arrivalTarget());
    if (name.startsWith('MEDIUM')) await load(page, 'AB');
  }
  async function release() {
    await page.evaluate(() => window.lab.unmount());
    await cdp.send('HeapProfiler.collectGarbage');
    await pause(250);
  }
  await use();
  await release();
  await pause(2000);
  await sample(0, 'baseline');
  for (let cycle = 1; cycle <= 20; cycle++) {
    await load(page, name, name === 'LARGE_OVERVIEW' ? 'A' : 'B');
    await pick(page, ...arrivalTarget());
    await sample(cycle, 'loaded');
    if (name.startsWith('MEDIUM')) await load(page, 'AB');
    await release();
    const resources = await page.evaluate(() => window.lab.resources());
    assert.ok(Object.values(resources).every(count => count === 0), JSON.stringify(resources));
    await sample(cycle, 'released');
  }
  await pause(2000);
  await sample(20, 'retained');
}

async function recovery(page) {
  await load(page, 'AB');
  async function inject(label, prepare, verify) {
    await prepare();
    const invariant = ({area, selected, camera, level, version, membership, face, temporary, cable}) =>
      ({area, selected, camera, level, version, membership, face, temporary, cable});
    const graphicHash = async () => createHash('sha256')
      .update(await page.evaluate(() => JSON.stringify(window.lab.graphics()))).digest('hex');
    const beforeHash = await graphicHash();
    const before = await state(page);
    await screenshot(page, label + '-before');
    if (before.activeMode === renderer) {
      if (!await page.evaluate(() => window.lab.lose())) {
        emit({action: 'loss-unavailable', label, backend: before.activeMode});
        return false;
      }
      await page.waitForFunction(mode => window.lab.state().activeMode === mode, fallback);
    }
    const after = await state(page);
    assert.equal(after.activeMode, fallback);
    assert.ok((await page.locator('h1').textContent()).includes(`(${renderer} → ${fallback})`));
    assert.equal(await page.locator('#status').textContent(), after.backendEvents.at(-1).reason);
    assert.deepEqual(invariant(after), invariant(before));
    assert.equal(await graphicHash(), beforeHash);
    await verify();
    await screenshot(page, label + '-after');
    emit({action: 'recovery', label, before: invariant(before), after: invariant(after),
      backend: after.activeMode, graphicSha256: beforeHash, events: after.backendEvents, actual: await page.evaluate(() => window.lab.contextAttributes())});
    return true;
  }
  if (profile === 'LIMITED-EMU') {
    assert.equal((await state(page)).activeMode, fallback);
    emit({action: 'startup-fallback', events: (await state(page)).backendEvents});
  }
  await inject('channel', async () => {
    await load(page, 'MEDIUM');
    await zoomTo(page, 2.2);
    await page.click('#rear');
    await page.click('#reveal');
    const id = oracle.readiness.MEDIUM.channel;
    await pick(page, id + ':2', point(id, 2));
  }, async () => {
    const id = oracle.readiness.MEDIUM.channel;
    await pick(page, id + ':2', point(id, 2));
  });
  // A fresh page in the same browser exercises a second loss with an exact Cable.
  if (profile !== 'LIMITED-EMU') await page.goto(location);
  const {id, candidates, exact} = oracle.bundle;
  await inject('cable', async () => {
    await load(page, 'PORT_HEAVY');
    await pick(page, id, {type: 'route', cables: candidates}, 'line');
    await page.locator(`[data-cable="${exact.entity_id}"]`).click();
  }, async () => {
    const line = await page.evaluate(() => window.lab.graphics().primitives.find(shape => shape.kind === 'cable').id);
    const {x, y} = await coordinates(page, line, 'line');
    const clip = {x: Math.floor(x) - 2, y: Math.floor(y) - 2, width: 5, height: 5};
    assert.ok(matchingPixels(decode(await page.screenshot({clip})), [164, 43, 32]) > 0);
    assert.deepEqual(await selection(page), {type: 'cable', ref: exact});
  });
  if ((await state(page)).activeMode === fallback) await control(page);
}

try {
  if (kind === 'cold') {
    for (let i = 0; i < 5; i++) {
      const start = performance.now();
      browser = await launch();
      const {page} = await pageFor(browser);
      assert.ok(await trial('cold', i, 'cold', async () => {
        await page.goto(location);
        const phases = await load(page, name);
        const exact = await pick(page, ...arrivalTarget());
        return {phases, exact, coldVerifiedMs: performance.now() - start};
      }));
      await browser.close();
    }
  } else {
    browser = await launch();
    const sys = await browser.newBrowserCDPSession();
    const {gpu} = await sys.send('SystemInfo.getInfo');
    const {arguments: browserArgs} = await sys.send('Browser.getBrowserCommandLine');
    let {page, cdp} = await pageFor(browser);
    emit({environment: {chromium: browser.version(), width, height, dpr: 1, gpu,
      cpuThrottle: profile === 'DEV' ? 1 : 4, disableGpu: browserArgs.includes('--disable-gpu'),
      graphicsFlags: browserArgs.filter(arg => /gpu|gl=|angle|raster/i.test(arg))}});
    const requests = new Set();
    const blockedOrigins = new Set();
    let workers = 0;
    if (kind === 'backend') {
      page.on('worker', () => workers++);
      await page.route('**/*', route => {
        const request = new URL(route.request().url());
        if (request.origin === new URL(url).origin) {
          requests.add(request.pathname);
          return route.continue();
        }
        blockedOrigins.add(request.origin);
        return route.abort();
      });
    }
    const projectionRequests = new Set();
    if (c2) page.on('request', request => projectionRequests.add(new URL(request.url()).pathname));
    await page.goto(location);
    assert.equal(await page.locator('#map').evaluate(node => node.localName), renderer === 'R1' ? 'svg' : 'canvas');
    if (kind === 'backend') {
      let phases;
      const start = performance.now();
      try {
        phases = await load(page, name);
      } catch (error) {
        if (!String(error).includes(`Error: ${renderer}:`)) throw error;
        emit({action: 'backend', available: false, error: String(error), requests: [...requests]});
      }
      if (phases) {
        const attributes = await page.evaluate(() => window.lab.contextAttributes());
        const [id, expected, target] = arrivalTarget();
        assert.equal(name, 'MEDIUM', 'The backend probe uses the MEDIUM default-LOD anchor');
        assert.equal(expected.type, 'point');
        const {x, y} = await coordinates(page, id, target);
        const clip = {x: Math.floor(x) - 2, y: Math.floor(y) - 2, width: 5, height: 5};
        const anchorPixels = matchingPixels(decode(await page.screenshot({clip})), [37, 79, 120]);
        const firstGraphicWallMs = performance.now() - start;
        assert.ok(anchorPixels > 0);
        const exact = await pick(page, ...arrivalTarget());
        assert.equal(workers, 0);
        emit({action: 'backend', available: true, attributes, phases, firstGraphicWallMs, anchorPixels, exact,
          requests: [...requests], blockedOrigins: [...blockedOrigins], workers});
        if (renderer === 'R4' && profile === 'DEV') {
          // A locally fulfilled document tests Chromium's origin policy without reaching an external host.
          const insecure = 'http://netmap-lab.invalid/';
          await page.route(insecure, route => route.fulfill({contentType: 'text/html', body: '<!doctype html><title>Origin probe</title>'}));
          await page.goto(insecure);
          const origin = await page.evaluate(() => ({url: location.href, secureContext: isSecureContext, navigatorGpu: Boolean(navigator.gpu)}));
          assert.deepEqual(origin, {url: insecure, secureContext: false, navigatorGpu: false});
          emit({action: 'http-origin-policy', ...origin});
        }
      }
    } else if (['control', 'control-1440', 'seed-control'].includes(kind)) await control(page);
    else if (kind === 'lifecycle') await lifecycle(page, cdp, sys);
    else if (kind === 'fallback') await recovery(page);
    else {
      const blank = await metrics(cdp);
      const blankMemory = kind === 'series' ? await memory(browser) : null;
      const initialMode = name === 'LARGE_OVERVIEW' ? 'A' : 'B';
      if (initialMode === 'A') {
        for (let attempt = 0; attempt < 2; attempt++) {
          const start = performance.now();
          const ok = await trial('overview-opening', attempt, 'probe', async () => {
            const phases = await load(page, name, initialMode);
            return {phases, verifiedMs: performance.now() - start};
          });
          if (ok) break;
          if (attempt === 1) throw Error('Repeated LARGE OVERVIEW opening failure');
          await page.close();
          ({page, cdp} = await pageFor(browser));
          await page.goto(location);
        }
      } else await load(page, name);
      emit({action: 'graphics-context', attributes: await page.evaluate(() => window.lab.contextAttributes())});
      if (['motion', 'motion-repeat', 'lod-motion'].includes(kind)) {
        await pick(page, ...arrivalTarget());
        await runMotion(page, cdp, sys);
        await screenshot(page, kind);
      } else if (kind === 'controls') {
        await controls(page);
      } else if (kind === 'trace') {
        await trace(page, cdp);
        if (renderer === 'R3' || renderer === 'R4') {
          emit({action: 'gpu-memory-point', counters: await gpuMemoryPoint(sys)});
        }
      } else {
        const loadedMemory = await memory(browser);
        const snapshots = {};
        const preparedInput = name.startsWith('LARGE_') ? null : await page.evaluate(async name => {
          const start = performance.now();
          const raw = await (await fetch(`./data/${name}-A.json`)).text();
          const receiveMs = performance.now() - start;
          const beforeParse = performance.now();
          window.labPrepared = JSON.parse(raw);
          return {receiveMs, parseMs: performance.now() - beforeParse, characters: raw.length};
        }, name);
        if (preparedInput) emit({action: 'prepared-input', ...preparedInput});
        const modes = name === 'LARGE_FOCUS' ? ['B'] : name === 'LARGE_OVERVIEW' ? ['A'] : ['A', 'B'];
        for (const mode of modes) {
          await load(page, name, mode);
          snapshots[mode] = [];
          for (let level = 0; level < 3; level++) {
            const snapshot = await lodSnapshot(page, level);
            assert.equal(snapshot.level, level);
            assert.deepEqual(snapshot.counts, passports[name].visible.FRONT[level]);
            assert.deepEqual(snapshot.membership, passports[name].members);
            snapshots[mode].push(snapshot);
            if (mode === 'B' && profile === 'DEV') await screenshot(page, 'lod-' + level);
          }
          let overBudget = 0;
          await repeat(`readiness-${mode}`, 50, async () => {
            const start = performance.now();
            const phases = await load(page, name, mode);
            assert.deepEqual(phases.membership, passports[name].members);
            const interaction = await pick(page, ...arrivalTarget());
            const verifiedMs = performance.now() - start;
            return {phases, interaction, verifiedMs, appliedWallMs: verifiedMs - (interaction.verifiedMs - interaction.wallMs)};
          }, row => {
            if (name !== 'LARGE_OVERVIEW' || row.phases.structureAt - row.phases.start <= 3000) return false;
            return ++overBudget === 2;
          });
        }
        if (modes.length === 2) assert.deepEqual(snapshots.A, snapshots.B);
        const levels = snapshots[modes.at(-1)];
        assert.equal(new Set(levels.map(s => JSON.stringify(s.counts))).size, 3);
        emit({action: 'scene-equivalence', ok: true, levels: levels.map(({level, counts, visibleJson, bounds}) =>
          ({level, counts, bounds, visibleSha256: createHash('sha256').update(visibleJson).digest('hex')}))});
        if (name !== 'LARGE_OVERVIEW') await zoomTo(page, 2.2);
        await page.locator('#map').press('Escape');
        await repeat('exact-input', 100, async i => {
          if (name === 'LARGE_OVERVIEW') {
            await page.locator('#map').press('Escape');
            return pick(page, ...arrivalTarget());
          }
          const {id, pick: expected} = oracle.readiness[name].focus[i % 4];
          assert.notDeepEqual(await selection(page), expected);
          return pick(page, id, expected);
        });
        const loaded = await metrics(cdp);
        emit({action: 'cdp-metrics', blank, loaded, blankMemory, loadedMemory, longTasks: (await state(page)).tasks});
        await screenshot(page, 'series');
        if (c2) emit({action: 'replay-requests', paths: [...projectionRequests]});
      }
    }
  }
} catch (error) {
  emit({action: 'series-error', ok: false, error: String(error)});
  throw error;
} finally {
  await browser?.close();
}

function arrivalTarget() {
  const {id, pick} = oracle.readiness[name].arrival;
  return [id, pick, pick.type === 'object' ? 'body' : 'box'];
}
