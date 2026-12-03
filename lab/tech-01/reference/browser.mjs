import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { gzipSync } from 'node:zlib';
const require = createRequire(new URL('../../../frontend/package.json', import.meta.url));
const { chromium } = require('@playwright/test');

const [name, profile = 'DEV', kind = 'series', results = 'lab/tech-01/results/LAB-03A/REV-01'] = process.argv.slice(2);
const url = 'http://127.0.0.1:15101/lab-reference/';
const oracle = JSON.parse(readFileSync(join(results, 'oracle.json'), 'utf8'));
const passports = JSON.parse(readFileSync(join(results, 'passports.json'), 'utf8'));
const output = join(results, `R1-${name}-${profile}-${kind}.jsonl`);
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
const load = (page, area, mode = 'B') =>
  page.evaluate(({area, mode}) => window.lab.load(area, mode, mode === 'A' ? window.labPrepared : undefined), {area, mode});
const selection = page => page.evaluate(() => window.lab.state().selected);
const canonical = (entity_type, entity_id) => ({ref_type: 'CANONICAL_FACT', entity_type, entity_id});
const point = (id, member = 1) => ({type: 'point', ref: canonical('ConnectionPoint', id), member});
const outlined = expected => ['point', 'object', 'module'].includes(expected?.type);

function observeSelection(page) {
  return page.evaluate(() => {
    const svg = document.querySelector('#map');
    const {selected, pointerApplied} = window.lab.state();
    const mark = svg.querySelector('[data-selection-for]');
    let graphic = null;
    if (mark) {
      const target = mark.dataset.selectionFor;
      const primitive = svg.querySelector(`[data-shape="${CSS.escape(target)}"]`);
      const bounds = mark.getBoundingClientRect(), viewport = svg.getBoundingClientRect();
      const style = getComputedStyle(mark);
      graphic = {target, aligned: Boolean(primitive) && ['x', 'y', 'width', 'height']
        .every(key => primitive.getAttribute(key) === mark.getAttribute(key)),
      visible: style.visibility === 'visible' && style.display !== 'none' && style.stroke !== 'none' &&
        parseFloat(style.strokeWidth) > 0 && bounds.width > 0 && bounds.height > 0 &&
        bounds.right > viewport.left && bounds.left < viewport.right &&
        bounds.bottom > viewport.top && bounds.top < viewport.bottom};
    }
    return {selected, pointerApplied, entry: window.labPointerEntry, graphic,
      hiddenContext: document.querySelector('#selection-context').value};
  });
}

function assertGraphic(graphic, target) {
  assert.deepEqual(graphic, target ? {target, aligned: true, visible: true} : null);
}

async function coordinates(page, id, type = 'box') {
  return page.evaluate(({id, type}) => {
    const node = document.querySelector(`[data-shape="${CSS.escape(id)}"]`);
    if (!node) throw Error('Shape not found: ' + id);
    const box = node.getBBox();
    const world = type !== 'line' ? new DOMPoint(box.x + box.width * (type === 'body' ? .85 : .5), box.y + box.height * (type === 'board' || type === 'body' ? .25 : .5)) :
      node.getPointAtLength(node.getTotalLength() * .57);
    const {x, y} = world.matrixTransform(node.getScreenCTM());
    const rect = document.querySelector('#map').getBoundingClientRect();
    if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) throw Error('Shape outside viewport: ' + id);
    return {x, y};
  }, {id, type});
}

async function pick(page, id, expected, type = 'box') {
  const {x, y} = await coordinates(page, id, type);
  const started = performance.now();
  await page.mouse.click(x, y);
  const {selected: actual, graphic, entry, pointerApplied} = await observeSelection(page);
  const wallMs = performance.now() - started;
  assert.deepEqual(actual, expected);
  assertGraphic(graphic, outlined(expected) ? id : null);
  assert.equal(pointerApplied?.eventAt, entry?.eventAt);
  assert.ok(pointerApplied?.appliedAt >= entry?.entryAt);
  return {expected, actual, graphic, wallMs, pointer: {
    eventToCaptureMs: entry.entryAt - entry.eventAt,
    eventToAppliedMs: pointerApplied.appliedAt - entry.eventAt,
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
    const svg = document.querySelector('#map');
    const counts = {};
    for (const shape of svg.querySelectorAll('[data-shape]')) {
      const kind = shape.getAttribute('class');
      counts[kind] = (counts[kind] ?? 0) + 1;
    }
    const state = window.lab.state();
    return {level: state.level, membership: state.membership, bounds: state.camera, counts, markup: svg.innerHTML};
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
async function repeat(action, count, fn) {
  let failures = 0;
  for (let i = 0; i < count + 5; i++) {
    if (!await trial(action, i, i < 5 ? 'warmup' : 'measured', () => fn(i))) failures++;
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
    writeFileSync(join(results, 'trace-' + name + '-' + profile + '.json.gz'), gzipSync(JSON.stringify(events)));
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
    return [memory].flat().map(process => ({...process, type: processInfo.find(p => p.id === process.Id)?.type}));
  } catch (error) {
    emit({action: 'memory-error', error: String(error)});
    return null;
  } finally {
    await cdp.detach();
  }
}
async function runMotion(page, cdp) {
  const pane = await page.locator('#map').boundingBox();
  for (let i = 0; i < 3; i++) {
    await trial('pan-zoom-30s', i, 'measured', async () => {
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
      while (performance.now() - start < 30000) {
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + 35, y + 20, {steps: 8});
        await page.mouse.move(x, y, {steps: 8});
        await page.mouse.up();
        await page.mouse.wheel(0, 35);
        await page.mouse.wheel(0, -35);
        cycles++;
      }
      const after = await state(page), cpuAfter = await metrics(cdp);
      assert.ok(after.cameraChanges > before.cameraChanges);
      assert.equal(after.layoutCount, before.layoutCount);
      assert.equal(after.routingCount, before.routingCount);
      assert.deepEqual(after.selected, before.selected);
      return {cycles, cameraChanges: after.cameraChanges - before.cameraChanges, camera: after.camera,
        layoutRecalculations: after.layoutCount - before.layoutCount, routingRecalculations: after.routingCount - before.routingCount,
        motion: await page.evaluate(() => window.motion), longTasks: after.tasks.slice(before.tasks.length),
        metricsBefore: cpuBefore, metricsAfter: cpuAfter};
    });
  }
}
async function screenshot(page, suffix) {
  const folder = join(results, 'svg-screens');
  mkdirSync(folder, {recursive: true});
  await page.screenshot({path: join(folder, `${name}-${profile}-${width}x${height}-${suffix}.png`)});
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
    assert.equal(await page.locator(`[data-shape="${oracle.dense}"]`).count(), 0);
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
    const lines = await page.locator('#map .cable').count();
    assert.ok(lines > 0);
    await screenshot(page, 'cable');
    return {expected: exact, actual: await selection(page), lines};
  }), true);

  assert.equal(await trial('channel-two', 0, 'probe', async () => {
    await load(page, 'SMALL');
    await zoomTo(page, 1.5);
    const {x, y} = await coordinates(page, oracle.channel);
    await page.mouse.move(x, y);
    await page.mouse.wheel(0, -180);
    await page.waitForFunction(() => window.lab.state().level === 2);
    const exact = await pick(page, oracle.channel + ':2', point(oracle.channel, 2));
    await screenshot(page, 'selected-channel');
    await zoomTo(page, 1.5);
    const hidden = await observeSelection(page);
    assert.deepEqual(hidden.selected, point(oracle.channel, 2));
    assertGraphic(hidden.graphic, null);
    assert.ok(hidden.hiddenContext);
    await zoomTo(page, 2.2);
    assertGraphic((await observeSelection(page)).graphic, oracle.channel + ':2');
    return {exact, hidden};
  }), true);
}

try {
  if (kind === 'cold') {
    for (let i = 0; i < 5; i++) {
      const start = performance.now();
      browser = await launch();
      const {page} = await pageFor(browser);
      await trial('cold', i, 'cold', async () => {
        await page.goto(url + '?manual');
        const phases = await load(page, name);
        const exact = await pick(page, ...arrivalTarget());
        return {phases, exact, coldVerifiedMs: performance.now() - start};
      });
      await browser.close();
    }
  } else {
    browser = await launch();
    const sys = await browser.newBrowserCDPSession();
    const {gpu} = await sys.send('SystemInfo.getInfo');
    const {page, cdp} = await pageFor(browser);
    emit({environment: {chromium: browser.version(), width, height, dpr: 1, gpu,
      cpuThrottle: profile === 'DEV' ? 1 : 4, disableGpu: args.length > 0}});
    await page.goto(url + '?manual');
    if (kind === 'control' || kind === 'control-1440') await control(page);
    else {
      const blank = await metrics(cdp);
      const blankMemory = kind === 'series' ? await memory(browser) : null;
      await load(page, name);
      if (kind === 'motion') {
        await pick(page, ...arrivalTarget());
        await runMotion(page, cdp);
        await screenshot(page, 'motion');
      } else if (kind === 'controls') {
        await controls(page);
      } else if (kind === 'trace') {
        await trace(page, cdp);
      } else {
        const loadedMemory = await memory(browser);
        const snapshots = {};
        const preparedInput = await page.evaluate(async name => {
          const start = performance.now();
          const raw = await (await fetch(`./data/${name}-A.json`)).text();
          const receiveMs = performance.now() - start;
          const beforeParse = performance.now();
          window.labPrepared = JSON.parse(raw);
          return {receiveMs, parseMs: performance.now() - beforeParse, characters: raw.length};
        }, name);
        emit({action: 'prepared-input', ...preparedInput});
        for (const mode of ['A', 'B']) {
          await load(page, name, mode);
          snapshots[mode] = [];
          for (let level = 0; level < 3; level++) {
            const snapshot = await lodSnapshot(page, level);
            assert.equal(snapshot.level, level);
            assert.deepEqual(snapshot.counts, passports[name].visible.FRONT[level]);
            assert.deepEqual(snapshot.membership, passports[name].members);
            snapshots[mode].push(snapshot);
          }
          await repeat(`readiness-${mode}`, 50, async () => {
            const start = performance.now();
            const phases = await load(page, name, mode);
            assert.deepEqual(phases.membership, passports[name].members);
            const interaction = await pick(page, ...arrivalTarget());
            return {phases, interaction, verifiedMs: performance.now() - start};
          });
        }
        assert.deepEqual(snapshots.A, snapshots.B);
        assert.equal(new Set(snapshots.B.map(s => JSON.stringify(s.counts))).size, 3);
        emit({action: 'scene-equivalence', ok: true, levels: snapshots.B.map(({level, counts, markup}) =>
          ({level, counts, markupBytes: Buffer.byteLength(markup)}))});
        await zoomTo(page, 2.2);
        await page.locator('#map').press('Escape');
        await repeat('exact-input', 100, async i => {
          const {id, pick: expected} = oracle.readiness[name].focus[i % 4];
          assert.notDeepEqual(await selection(page), expected);
          return pick(page, id, expected);
        });
        const loaded = await metrics(cdp);
        emit({action: 'cdp-metrics', blank, loaded, blankMemory, loadedMemory, longTasks: (await state(page)).tasks});
        await screenshot(page, 'series');
      }
    }
  }
} finally {
  await browser?.close();
}

function arrivalTarget() {
  const {id, pick} = oracle.readiness[name].arrival;
  return [id, pick, pick.type === 'object' ? 'body' : 'box'];
}
