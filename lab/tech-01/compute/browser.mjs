import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {appendFileSync, writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {promisify} from 'node:util';
import {brute, probes} from './oracle.mjs';

const require = createRequire(new URL('../../../frontend/package.json', import.meta.url));
const {chromium} = require('@playwright/test');
const [out, profile, ...only] = process.argv.slice(2);
const file = join(out, 'browser-' + profile + (only.length ? '-' + only.join('-') : '') + '.jsonl');
writeFileSync(file, '', {flag: 'wx'});
const log = (action, data) => appendFileSync(file, JSON.stringify({profile, action, ...data}) + '\n');
const limited = profile === 'LIMITED';
const browser = await chromium.launch({headless: false, args: limited ? ['--disable-gpu'] : []});
const system = await browser.newBrowserCDPSession();
const extended = limited ? 2 : 1;
const selectionTimeout = 4000;
const url = 'http://127.0.0.1:15101/lab-compute/';
const chosen = (name, mode) => !only.length || only.includes(name + mode) || only.includes(name);
let page, cdp;
async function setup() {
  await page?.context().close();
  page = await browser.newPage({viewport: {width: 1920, height: 1080}, deviceScaleFactor: 1, locale: 'ru-RU'});
  page.on('pageerror', error => log('page-error', {error: String(error)}));
  cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', {rate: 4});
  await page.goto(url);
}
async function memory() {
  try {
    const {processInfo} = await system.send('SystemInfo.getProcessInfo');
    const ids = processInfo.map(({id}) => id).filter(Number.isSafeInteger);
    const {stdout} = await promisify(execFile)('powershell.exe', ['-NoProfile', '-Command',
      'Get-Process -Id ' + ids.join(',') +
      ' -ErrorAction SilentlyContinue | Select-Object Id,WorkingSet64 | ConvertTo-Json -Compress; exit 0'],
    {windowsHide: true, timeout: 5000});
    const processes = [JSON.parse(stdout)].flat();
    return {workingSet: processes.reduce((sum, p) => sum + p.WorkingSet64, 0), processes};
  } catch (error) {
    return {workingSet: null, error: String(error)};
  }
}
const read = () => page.evaluate(() => window.compute.read());
const reset = () => page.evaluate(() => window.compute.reset());
function opened(name, mode, options) {
  return page.evaluate(([n, m, o]) => window.compute.open(n, m, o), [name, mode, options]);
}
async function deadline(action) {
  const controller = new AbortController();
  try {
    return await Promise.race([action, delay(30_000, undefined, {signal: controller.signal}).then(() => {
      throw Error('30 s opening cutoff');
    })]);
  } finally { controller.abort(); }
}

async function pickTest(name, mode) {
  const shapes = await page.evaluate(() => compute.primitives());
  const desired = name === 'MEDIUM43' || ['AREA', 'FOCUS'].includes(name) ? 'point' : 'object';
  const targets = shapes.filter(shape => shape.pick?.type === desired && shape.w >= 6).map(shape => ({
    x: shape.x + shape.w / 2, y: shape.y + shape.h / 2, pick: shape.pick,
  })).filter(target => JSON.stringify(brute(shapes, target.x, target.y)) === JSON.stringify(target.pick)).slice(0, 12);
  assert.ok(targets.length > 1, name);
  for (let i = -5; i < 100; i++) {
    const target = targets[(i + 5) % targets.length];
    await reset();
    const position = await page.evaluate(({x, y}) => compute.position(x, y), target);
    await page.mouse.click(position.x, position.y);
    await page.waitForFunction(() => compute.read().clicks.length > 0, null, {timeout: selectionTimeout});
    const {clicks: [observed]} = await read();
    log('input', {name, mode, i, expected: target.pick, ...observed});
    assert.deepEqual(observed.hit, target.pick);
  }
}

async function control(name, mode) {
  const options = {view: {temporary: true}};
  await opened('AB', mode, options);
  const shapes = await page.evaluate(() => compute.primitives());
  const all = probes(shapes);
  const coordinates = Array.from({length: 100}, (_, i) => all[Math.floor(i * all.length / 100)]);
  const expected = coordinates.map(([x, y]) => brute(shapes, x, y));
  const observed = await page.evaluate(points => points.map(([x, y]) => compute.choose(x, y)), coordinates);
  log('CONTROL', {name, mode, coordinates, expected, observed});
  assert.deepEqual(observed, expected);
}

async function series(name, mode) {
  await setup();
  log('baseline', {name, mode, ...await memory()});
  let success = false;
  for (let i = -5, overWall = 0, overMemory = 0, failed = 0; i < 50; i++) {
    await reset();
    try {
      const sample = [ -5, -4, 0, 49].includes(i);
      const opening = opened(name, mode, {probe: name === 'MEDIUM43' ? i + 6 : 0});
      const during = sample ? delay(100).then(memory) : null;
      const result = await deadline(opening);
      const {tasks, heap} = await read();
      const ws = during ? await during : {};
      log('open', {name, mode, i, ...result, tasks, heap, ...ws});
      success = true;
      if (result.control) assert.ok(result.control.correct);
      const large = name === 'FULL' || name === 'OVERVIEW';
      const wallBudget = (large ? 3000 : name === 'MEDIUM43' ? 1000 : 500) * extended;
      const memoryBudget = large ? 1_500_000_000 : 1_000_000_000;
      overWall = result.wall > wallBudget ? overWall + 1 : 0;
      if (Number.isFinite(ws.workingSet)) overMemory = ws.workingSet > memoryBudget ? overMemory + 1 : 0;
      const reasons = [overWall >= 2 && 'wall', overMemory >= 2 && 'working set'].filter(Boolean);
      if (large && reasons.length) {
        log('cutoff', {name, mode, i, reasons});
        break;
      }
    } catch (error) {
      log('failure', {name, mode, i, error: String(error)});
      if (!String(error).includes('30 s opening cutoff')) throw error;
      await setup();
      success = false;
      if (++failed === 2) { log('cutoff', {name, mode, i, reasons: ['30 s twice']}); break; }
    }
  }
  if (success) {
    await page.screenshot({path: join(out, profile + '-' + mode + '-' + name + '.png')});
    await pickTest(name, mode);
  }
  if (name === 'MEDIUM43') {
    for (let i = -5; i < 50; i++) {
      const idle = await page.evaluate(i => compute.exercise(i), i);
      assert.ok(idle.correct);
      log('idle', {name, mode, i, ...idle});
    }
    await control(name, mode);
  }
}

async function reveal(mode, routeOnly = false) {
  await setup();
  await opened('OVERVIEW', mode);
  const shapes = await page.evaluate(() => compute.primitives());
  const target = shapes.filter(s => s.kind === 'route').flatMap(s =>
    s.points.slice(1).map(([bx, by], i) => ({x: (s.points[i][0] + bx) / 2,
      y: (s.points[i][1] + by) / 2, pick: s.pick}))).find(p =>
    brute(shapes, p.x, p.y)?.route === p.pick.route);
  assert.ok(target);
  const setupPick = async () => {
    const position = await page.evaluate(({x, y}) => compute.position(x, y), target);
    await page.mouse.click(position.x, position.y);
    await page.waitForFunction(() => compute.read().clicks.length > 0);
    assert.deepEqual((await read()).clicks[0].hit, target.pick);
  };
  let expected;
  for (let i = -5; i < 50; i++) {
    if (i !== -5) await opened('OVERVIEW', mode);
    await reset();
    await setupPick();
    const area = await deadline(page.evaluate(mode => compute.reveal(mode), mode));
    assert.equal(area.route, target.pick.route);
    assert.ok(area.cables.length > 0);
    expected ??= area.cables;
    assert.deepEqual(area.cables, expected);
    if (routeOnly) {
      const displayed = await page.locator('#resolved').evaluate(node => JSON.parse(node.value));
      assert.deepEqual(displayed, area.cables);
    }
    log(routeOnly ? 'reveal-route-detail' : 'reveal-group', {mode, i, ...area});
    if (routeOnly) continue;
    const savedArea = await deadline(opened('AREA', mode));
    log('reveal-area', {mode, i, ...savedArea});
    const focus = await deadline(opened('FOCUS', mode));
    log('reveal-focus', {mode, i, ...focus});
  }
  if (!routeOnly) await pickTest('FOCUS', mode);
}

async function races() {
  await setup();
  await opened('FOCUS', 'M');
  for (const test of ['cancel', 'stale']) {
    await reset();
    const work = opened('FULL', 'W');
    await page.waitForFunction(() => compute.read().events.some(e => e.type === 'processing'), null, {timeout: 30_000});
    if (test === 'cancel') {
      const response = await page.evaluate(() => compute.cancel());
      assert.deepEqual(await work, {discarded: true});
      const {events, name} = await read();
      assert.equal(name, 'FOCUS');
      assert.ok(!events.some(event => event.type === 'result'));
      log('cancel', {response, events, name});
    } else {
      const next = await opened('AREA', 'M', {keepWorker: true});
      assert.deepEqual(await deadline(work), {discarded: true});
      const {events, name, revision} = await read();
      assert.equal(name, 'AREA');
      assert.equal(revision, next.revision);
      const late = events.find(event => event.type === 'stale');
      assert.ok(late?.at >= next.ready);
      log('stale', {events, name, revision, areaReady: next.ready});
      await page.screenshot({path: join(out, profile + '-AREA-after-stale.png')});
    }
  }
}

async function motion(mode) {
  await setup();
  await opened('MEDIUM43', mode);
  const result = await page.evaluate(async mode => {
    const samples = [], start = performance.now();
    const opening = compute.open('MEDIUM43', mode);
    for (let i = 0; i < 24; i++) {
      await new Promise(resolve => requestAnimationFrame(resolve));
      const at = performance.now();
      compute.move(i % 2 ? -3 : 3, 0);
      samples.push({at: at - start, draw: performance.now() - at});
    }
    return {opening: await opening, samples, tasks: compute.read().tasks};
  }, mode);
  log('motion', {mode, ...result});
}

try {
  log('environment', {chromium: browser.version(), width: 1920, height: 1080, dpr: 1, cpuThrottle: 4,
    flags: limited ? ['--disable-gpu'] : [], gpu: (await system.send('SystemInfo.getInfo')).gpu});
  for (const name of ['MEDIUM43', 'FULL', 'OVERVIEW']) {
    for (const mode of ['M', 'W']) if (chosen(name, mode)) await series(name, mode);
  }
  for (const mode of ['M', 'W']) if (chosen('REVEAL', mode)) await reveal(mode);
  if (only.includes('ROUTE-DETAIL')) for (const mode of ['M', 'W']) await reveal(mode, true);
  if (chosen('RACES', 'W') && (!limited || only.length)) await races();
  if (!limited) {
    for (const mode of ['M', 'W']) if (chosen('MOTION', mode)) await motion(mode);
  }
} finally {
  await browser.close();
}
