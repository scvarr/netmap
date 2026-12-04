import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {appendFileSync, readFileSync, writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {promisify} from 'node:util';
import {brute, probes} from '../compute/oracle.mjs';
import {prepare, visible} from '../reference/scene.mjs';

const require = createRequire(new URL('../../../frontend/package.json', import.meta.url));
const {chromium} = require('@playwright/test');
const [out, profile, ...only] = process.argv.slice(2);
assert.ok(['STANDARD', 'LIMITED'].includes(profile));
const file = join(out, ['browser', profile, ...only].join('-') + '.jsonl');
writeFileSync(file, '', {flag: 'wx'});
const log = (check, data) => appendFileSync(file, JSON.stringify({profile, check, ...data}) + '\n');
const url = 'http://127.0.0.1:15101/lab-integrated/';
const flags = profile === 'LIMITED' ? ['--disable-gpu'] : [];
const browser = await chromium.launch({headless: false, args: flags});
const system = await browser.newBrowserCDPSession();
const page = await browser.newPage({viewport: {width: 1920, height: 1080}, deviceScaleFactor: 1, locale: 'ru-RU'});
page.setDefaultTimeout(15000);
const cdp = await page.context().newCDPSession(page);
const state = () => page.evaluate(() => integrated.state());
const telemetry = () => page.evaluate(() => integrated.telemetry());
const open = (name, source, options) => page.evaluate(([n, s, o]) => integrated.open(n, s, o), [name, source, options]);
const release = () => page.evaluate(() => integrated.release());
const data = async name => (await (await page.request.get(url + 'data/' + name + '.json')).json());
const front = {level: 2, face: 'FRONT', temporary: false};
const oracle = JSON.parse(readFileSync(new URL('../results/LAB-03C2/oracle.json', import.meta.url)));

async function click(x, y, expected) {
  const point = await page.evaluate(([x, y]) => integrated.position(x, y, 2), [x, y]);
  await page.mouse.click(point.x, point.y);
  const {lastPick} = await state();
  assert.ok(lastPick.trusted);
  assert.deepEqual(lastPick.picked, expected);
  assert.equal(lastPick.overlay, Boolean(expected));
  return lastPick;
}

async function pixels() {
  return page.locator('canvas').evaluate(canvas => {
    const bytes = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    let ink = 0;
    for (let i = 0; i < bytes.length; i += 4) {
      if (bytes[i] === 177 && bytes[i + 1] === 55 && bytes[i + 2] === 0 && bytes[i + 3] === 255) ink++;
    }
    return ink;
  });
}

const coords = shape => shape.points
  ? shape.points.slice(1).map(([x, y], i) => [(x + shape.points[i][0]) / 2, (y + shape.points[i][1]) / 2])
  : [[shape.x + shape.w / 2, shape.y + shape.h / 2]];
const target = (shapes, accept) => {
  for (const shape of shapes.filter(accept)) {
    const at = coords(shape).find(([x, y]) => JSON.stringify(brute(shapes, x, y)) === JSON.stringify(shape.pick));
    if (at) return {at, pick: shape.pick, shape};
  }
  throw Error('Нет пригодной контрольной координаты');
};

async function control() {
  const payload = await data('AB');
  const scene = prepare(payload);
  const focusScene = prepare(await data('FOCUS'));
  const groups = [
    {name: 'AB', scene, view: front, n: 35},
    {name: 'FOCUS', scene: focusScene, view: {...front, face: 'REAR'}, n: 20},
    {name: 'AB', scene, view: {...front, temporary: true}, n: 25},
    {name: 'AB', scene, view: {...front, level: 0}, n: 20},
  ];
  for (const {name, scene, view, n} of groups) {
    assert.ok((await open(name, 'replay', {view})).ready);
    const shapes = visible(scene, view);
    const cases = probes(shapes).filter(([x, y]) => Number.isInteger(x * 2) && Number.isInteger(y * 2));
    const points = Array.from({length: n}, (_, i) => cases[Math.floor(i * cases.length / n)]);
    for (const [x, y] of points) {
      const expected = brute(shapes, x, y);
      const observed = await click(x, y, expected);
      const ink = await pixels();
      assert.equal(ink > 0, Boolean(expected));
      log('control', {name, view, expected, observed, ink});
    }
  }
  // The accepted captured fixtures contain no empty sockets. Inject a presentation-only
  // socket over the body for this negative probe, keeping all canonical refs unchanged.
  const presentation = payload.response.nodes[0].attributes.blueprint_presentation;
  presentation.module_sockets = [{socket_key: 'LAB-05-empty', panel_key: presentation.panels[0].panel_key,
    installed: false, panel_local_position: {x: 0.5, y: 0.5}}];
  const blocker = visible(prepare(payload), front).find(shape => shape.blocker);
  assert.ok(blocker);
  const intercept = route => route.fulfill({json: payload});
  await page.route('**/data/AB.json', intercept, {times: 1});
  assert.ok((await open('AB', 'replay', {view: front})).ready);
  assert.ok(brute(visible(scene, front), ...coords(blocker)[0]));
  const blocked = await click(...coords(blocker)[0], null);
  const socketInk = await pixels();
  assert.equal(socketInk, 0);
  log('negative', {kind: 'socket-blocker', blocked, ink: socketInk, syntheticPresentation: true});
  const full = visible(scene, front);
  const exact = target(full, shape => shape.pick?.ref?.entity_id === oracle.dense);
  await open('AB', 'replay', {view: front});
  await click(...exact.at, exact.pick);
  await page.screenshot({path: join(out, profile + '-exact.png')});
  const before = await state();
  const coarse = {...front, level: 0};
  await open('AB', 'replay', {view: coarse});
  assert.equal(await pixels(), 0);
  assert.deepEqual((await state()).picked, before.picked);
  assert.deepEqual((await state()).camera, before.camera);
  const hidden = await click(...exact.at, brute(visible(scene, coarse), ...exact.at));
  assert.notDeepEqual(hidden.picked, exact.pick);
  log('negative', {kind: 'hidden-lod', hidden, retained: before.picked});
  const rear = target(visible(focusScene, {...front, temporary: true}), shape =>
    shape.face === 'REAR' && shape.pick?.type === 'point' && shape.pick.member);
  await open('FOCUS', 'replay', {view: front});
  const behind = await click(...rear.at, brute(visible(focusScene, front), ...rear.at));
  assert.notDeepEqual(behind.picked, rear.pick);
  await open('FOCUS', 'replay', {view: {...front, temporary: true}});
  log('negative', {kind: 'face-and-temporary', behind, revealed: await click(...rear.at, rear.pick)});
  for (const name of ['AB', 'ABC', 'ABCD']) {
    const shape = target(visible(prepare(await data(name)), {...front, temporary: true}), shape =>
      shape.id === oracle.maps[name].portal);
    assert.ok((await open(name, 'replay', {view: {...front, temporary: true}})).ready);
    const expected = oracle.maps[name];
    assert.equal(shape.pick.local.entity_id, expected.local);
    assert.equal(shape.pick.remote.entity_id, expected.remote);
    assert.deepEqual(shape.pick.cable, expected.cable);
    assert.deepEqual(shape.pick.connectionMember, expected.connectionMember);
    const hit = await click(...shape.at, shape.pick);
    const ink = await pixels();
    assert.ok(ink > 0);
    log('continuation', {name, hit, ink});
    if (name === 'AB') await page.screenshot({path: join(out, profile + '-continuation.png')});
  }
}

async function journey() {
  const overview = await data('OVERVIEW');
  const areaPayload = await data('group-5');
  const focusPayload = await data('FOCUS');
  const route = target(overview.shapes, shape => shape.pick?.type === 'route-group' && shape.pick.area === 5);
  const expectedRoute = prepare(areaPayload).shapes.find(shape => shape.id === route.shape.id).pick;
  const expectedFocus = prepare(focusPayload);
  const connected = new Set(focusPayload.response.edges.filter(edge => edge.from_node_id !== edge.to_node_id)
    .flatMap(edge => edge.attributes.endpoint_pairs.flatMap(pair =>
      [pair.from_connection_point_id, pair.to_connection_point_id])));
  assert.equal(focusPayload.response.l1_off_map_continuations.length, 0);
  const projectionRequests = [];
  const track = request => {
    if (new URL(request.url()).pathname === '/api/v1/topology/projection') {
      const {layer, detail_level, scope} = request.postDataJSON();
      projectionRequests.push({layer, detail_level, scope});
    }
  };
  page.on('request', track);
  for (const source of ['live', 'replay']) {
    await release();
    for (let i = -5; i < 50; i++) {
      const start = await page.evaluate(() => integrated.overview());
      assert.ok(start.ready);
      await click(...route.at, route.pick);
      const {camera, picked} = await state();
      const area = await page.evaluate(s => integrated.area(s), source);
      if (!area?.ready) { log('journey-unavailable', {source, i, start, area}); break; }
      assert.deepEqual(area.picked, expectedRoute);
      if (i === -5) assert.deepEqual(await page.evaluate(() => integrated.shapes()), visible(prepare(areaPayload), front));
      if (i === 0) {
        assert.ok(await pixels() > 0);
        const cable = expectedRoute.cables[0];
        await page.locator('#cables').selectOption(cable.entity_id);
        await page.waitForFunction(() => document.getElementById('status').value.startsWith('group-5'));
        const cableView = {...front, cable: cable.entity_id};
        const exact = target(visible(prepare(areaPayload), cableView), shape => shape.pick?.type === 'cable');
        const actual = await click(...exact.at, exact.pick);
        const ink = await pixels();
        assert.ok(ink > 0);
        log('cable', {source, expected: exact.pick, actual, ink});
        await page.locator('#cables').selectOption('');
        await page.waitForFunction(() => document.getElementById('status').value.startsWith('group-5'));
        const channel = target(visible(prepare(areaPayload), front), shape => shape.pick?.member === 2);
        const observed = await click(...channel.at, channel.pick);
        const channelInk = await pixels();
        assert.ok(channelInk > 0);
        log('channel', {source, expected: channel.pick, observed, ink: channelInk});
      }
      const focus = await page.evaluate(s => integrated.focus(s), source);
      if (!focus.ready) { log('journey-unavailable', {source, i, start, area, focus}); break; }
      const expected = visible(expectedFocus, front);
      if (i === -5) assert.deepEqual(await page.evaluate(() => integrated.shapes()), expected);
      const point = target(expected, shape => shape.pick?.member !== undefined);
      await click(...point.at, point.pick);
      if (i === 0) await page.screenshot({path: join(out, profile + '-' + source + '-focus.png')});
      const returned = await page.evaluate(() => integrated.overview());
      assert.deepEqual((await state()).camera, camera);
      assert.deepEqual((await state()).picked, picked);
      if (focus.details) {
        const ids = focusPayload.query.scope.include_entities.map(ref => ref.entity_id);
        const [details, occupancy] = focus.details;
        if (!details.error) {
          assert.equal(details.physical_object.source_ref.entity_id, ids[0]);
          const node = focusPayload.response.nodes.find(node => node.source_refs.some(ref => ref.entity_id === ids[0]));
          assert.deepEqual(details.connection_points.map(point => point.connection_point_ref.entity_id).sort(),
            node.attributes.connection_points.map(point => point.connection_point_id).sort());
        }
        if (!occupancy.error) {
          assert.deepEqual(occupancy.map(item => item.physical_object_ref.entity_id).sort(), ids.sort());
          for (const item of occupancy) {
            const node = focusPayload.response.nodes.find(node => node.source_refs.some(ref =>
              ref.entity_id === item.physical_object_ref.entity_id));
            const points = node.attributes.connection_points;
            const used = points.filter(point => connected.has(point.connection_point_id)).length;
            const expected = points.some(point => point.cardinality !== 1) ? null :
              {total_ports: points.length, connected_ports: used, free_ports: points.length - used};
            assert.deepEqual(item.occupancy ?? null, expected);
          }
        }
        focus.details = [details.error ?? details.connection_points.length, occupancy];
      }
      log('journey', {source, i, start, area, focus, returned, restored: true});
    }
  }
  page.off('request', track);
  assert.ok(projectionRequests.every(request => request.layer === 'L1' &&
    request.detail_level === 'PHYSICAL_OBJECT' && request.scope.include_entities.length > 0));
  log('api', {requests: (await telemetry()).api, projectionRequests});
}

async function perform(id, value) {
  const locator = page.locator('#' + id);
  if (value === undefined) await locator.click();
  else {
    await locator.click();
    await page.keyboard.press('Control+a');
    await page.keyboard.insertText(value);
  }
}

async function background() {
  const plan = ['MEDIUM42', 'group-5', 'MEDIUM43', 'AREA'];
  for (const mode of ['idle', 'worker']) {
    for (let run = 0; run < 5; run++) {
      await release();
      assert.ok((await open('FOCUS')).ready);
      const before = await telemetry();
      const active = mode === 'worker' ? page.evaluate(plan => integrated.background(plan, 10000), plan) : null;
      if (active) await page.waitForFunction(() => integrated.state().jobs === 1);
      const start = Date.now();
      for (let step = 0; step < 5; step++) {
        await perform('rows');
        await perform('filter', 'AR');
        await perform('row-a');
        await perform('notes');
        await perform('note', 'Проверка ' + step);
        const wait = start + (step + 1) * 2000 - Date.now();
        if (wait > 0) await delay(wait);
      }
      const campaign = await active;
      const after = await telemetry();
      const actions = after.actions.slice(before.actions.length);
      const expected = step => [['tab', 'rows'], ['filter', ['AREA']], ['table', 'AREA'],
        ['tab', 'notes'], ['form', 'Проверка ' + step]];
      assert.deepEqual(actions.map(action => [action.kind, action.value]),
        Array.from({length: 5}, (_, i) => expected(i)).flat());
      assert.ok(actions.every(action => action.trusted && action.observed));
      log('background', {mode, run, elapsed: Date.now() - start, campaign, actions,
        tasks: after.tasks.slice(before.tasks.length)});
    }
  }
}

async function races() {
  await release();
  assert.ok((await open('FOCUS')).ready);
  const snapshot = await state();
  // Schedule cancellation and supersession on LAB-04's processing signal.
  for (const test of ['cancel', 'stale']) {
    const result = await page.evaluate(async test => {
      const started = performance.now();
      const processing = integrated.processing();
      const work = integrated.open('MEDIUM43');
      await Promise.race([processing, work.then(result => { throw Error(JSON.stringify(result)); })]);
      const trigger = performance.now();
      const next = test === 'cancel' ? await integrated.cancel() :
        await integrated.open('FOCUS', 'replay', {keepJob: true});
      return {elapsed: performance.now() - started, reaction: performance.now() - trigger, work: await work, next};
    }, test);
    assert.ok(result.work.processing && result.work.discarded);
    if (test === 'stale') assert.equal(result.work.stale, true);
    const saved = await state();
    assert.equal(saved.name, 'FOCUS');
    assert.deepEqual(saved.camera, snapshot.camera);
    log(test, result);
  }
  await release();
  assert.ok((await open('FOCUS')).ready);
  const rejectWorker = route => route.abort('failed');
  await page.route(/\/assets\/worker-.*\.js$/, rejectWorker);
  const unavailable = await open('MEDIUM43');
  assert.ok(unavailable.error);
  assert.equal((await state()).name, 'FOCUS');
  assert.ok((await open('OVERVIEW')).ready);
  assert.ok((await open('FOCUS')).ready);
  await page.unroute(/\/assets\/worker-.*\.js$/, rejectWorker);
  log('fallback', {unavailable, focusAndOverview: true});
}

async function motion() {
  for (const name of ['MEDIUM43', 'OVERVIEW']) {
    await page.evaluate(name => integrated.prepareMotion(name), name);
    for (let run = 0; run < 3; run++) {
      const before = (await telemetry()).tasks.length;
      const {samples, duration} = await page.evaluate(() => integrated.motion(30000));
      assert.deepEqual([...new Set(samples.map(sample => sample.level))].sort(), [0, 1, 2]);
      const shapes = await page.evaluate(() => integrated.shapes());
      const object = target(shapes, shape => shape.pick?.type === 'object');
      const hit = await click(...object.at, object.pick);
      if (run === 2) await page.screenshot({path: join(out, profile + '-' + name + '-motion.png')});
      log('motion', {name, run, duration, samples, hit, tasks: (await telemetry()).tasks.slice(before), presentedFrames: null});
    }
  }
}

async function readiness() {
  for (let i = -5; i < 50; i++) {
    const result = await open('MEDIUM43');
    assert.ok(result.ready);
    log('readiness', {i, ...result});
  }
}

let workerSession;
let workerMessageId = 0;
const workerReplies = new Map();
async function workerHeap() {
  if (!workerSession) return null;
  const sessionId = workerSession;
  const id = ++workerMessageId;
  const result = new Promise(resolve => workerReplies.set(id, resolve));
  try {
    await cdp.send('Target.sendMessageToTarget', {sessionId, message: JSON.stringify({id, method: 'Runtime.getHeapUsage'})});
    return await Promise.race([result, delay(250, null)]);
  } catch {
    return null;
  } finally { workerReplies.delete(id); }
}

async function memory() {
  const snapshot = await state();
  try {
    const heapSample = await workerHeap();
    const {processInfo} = await system.send('SystemInfo.getProcessInfo');
    const ids = processInfo.map(({id}) => id).filter(Number.isSafeInteger);
    const command = `
      $labPids = @(${ids.join(',')})
      $processes = @(Get-Process -Id $labPids -ErrorAction SilentlyContinue | Select-Object Id,WorkingSet64)
      $gpu = @(Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUProcessMemory -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -match '^pid_([0-9]+)_' -and $labPids -contains [int]$Matches[1] } |
        Select-Object Name,DedicatedUsage,SharedUsage)
      @{processes=$processes; gpu=$gpu} | ConvertTo-Json -Compress -Depth 4
    `;
    const {stdout} = await promisify(execFile)('powershell.exe', ['-NoProfile', '-Command', command],
    {windowsHide: true, timeout: 5000});
    const {processes, gpu} = JSON.parse(stdout);
    return {...snapshot, ...await cdp.send('Runtime.getHeapUsage'),
      workingSet: processes.reduce((sum, p) => sum + p.WorkingSet64, 0), processes,
      workerHeap: heapSample, gpuMemory: gpu.length ? gpu : null, swap: null, sampledAt: Date.now()};
  } catch (error) { return {...snapshot, workingSet: null, error: String(error)}; }
}

async function lifecycle() {
  cdp.on('Target.attachedToTarget', ({sessionId, targetInfo}) => {
    if (targetInfo.type === 'worker') workerSession = sessionId;
  });
  cdp.on('Target.detachedFromTarget', ({sessionId}) => {
    if (workerSession === sessionId) workerSession = undefined;
  });
  cdp.on('Target.receivedMessageFromTarget', ({message}) => {
    const {id, result} = JSON.parse(message);
    workerReplies.get(id)?.(result ?? null);
  });
  await cdp.send('Target.setAutoAttach', {autoAttach: true, waitForDebuggerOnStart: false, flatten: false});
  const compact = await data('OVERVIEW');
  const route = target(compact.shapes, shape => shape.pick?.type === 'route-group' && shape.pick.area === 5);
  async function stable() {
    await release();
    await cdp.send('HeapProfiler.collectGarbage');
    await delay(1200);
    return memory();
  }
  async function path(name) {
    if (name === 'MEDIUM43') assert.ok((await open(name)).ready);
    else {
      assert.ok((await page.evaluate(() => integrated.overview())).ready);
      await click(...route.at, route.pick);
      assert.ok((await page.evaluate(() => integrated.area('replay'))).ready);
      assert.ok((await page.evaluate(() => integrated.focus('replay'))).ready);
    }
  }
  for (const name of ['MEDIUM43', 'OVERVIEW']) {
    await path(name);
    const baseline = await stable();
    assert.equal(baseline.listeners + baseline.jobs + baseline.worker + baseline.scenes, 0);
    const started = Date.now();
    for (let run = 0; run < 20; run++) {
      let done = false;
      const work = path(name).finally(() => { done = true; });
      const during = [];
      do { during.push(await memory()); } while (!done);
      await work;
      const loaded = await memory();
      await release();
      const released = await state();
      assert.equal(released.listeners + released.jobs + released.worker + released.scenes + released.indexBytes, 0);
      log('lifecycle-cycle', {name, run, during, loaded, released});
    }
    log('lifecycle-end', {name, started, baseline, final: await stable()});
  }
  await cdp.send('Target.setAutoAttach', {autoAttach: false, waitForDebuggerOnStart: false, flatten: false});
}

try {
  await cdp.send('Emulation.setCPUThrottlingRate', {rate: 4});
  await page.goto(url);
  const {gpu} = await system.send('SystemInfo.getInfo');
  log('environment', {chromium: browser.version(), flags, viewport: page.viewportSize(), gpu,
    features: await page.evaluate(() => ({dpr: devicePixelRatio,
      webgl: Boolean(document.createElement('canvas').getContext('webgl')), webgpu: Boolean(navigator.gpu)}))});
  for (const check of [control, journey, races, readiness, background, motion, lifecycle]) {
    if (only.length && !only.includes(check.name)) continue;
    try { await check(); }
    catch (error) {
      process.exitCode = 1;
      log('error', {at: check.name, error: String(error), stack: error.stack});
    }
  }
} finally {
  await browser.close();
}
