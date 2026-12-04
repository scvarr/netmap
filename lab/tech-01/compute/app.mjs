import {renderer} from '../reference/canvas.mjs';
import {prepareView} from './prepare.mjs';
import {lookup} from './spatial.mjs';

const $ = selector => document.querySelector(selector);
const canvas = $('canvas');
const draw = renderer(canvas);
const status = $('#status');
const selection = $('#selection');
const resolved = $('#resolved');
const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
const view = {face: 'FRONT', temporary: false, level: 2};
let revision = 0, request = 0, worker, workerReady, settleReady, inflight, fetching, current, picked, camera;
let events = [], tasks = [], clicks = [], controls = [];
new PerformanceObserver(list => {
  for (const {startTime, duration} of list.getEntries()) tasks.push({startTime, duration});
}).observe({type: 'longtask'});

function stopWorker() {
  worker?.terminate();
  worker = workerReady = undefined;
  settleReady?.();
  settleReady = undefined;
  inflight?.resolve(null);
  inflight = undefined;
}

function invalidate(terminate) {
  revision++;
  fetching?.abort();
  if (terminate) stopWorker();
}

function ensureWorker() {
  if (worker) return workerReady;
  worker = new Worker(new URL('./worker.mjs', import.meta.url), {type: 'module'});
  const instance = worker;
  workerReady = new Promise((resolve, reject) => {
    settleReady = resolve;
    instance.onerror = error => {
      reject(Error(error.message));
      inflight?.reject(Error(error.message));
      stopWorker();
    };
    instance.onmessage = ({data}) => {
      if (instance !== worker) return;
      if (data.type === 'ready') { settleReady = undefined; resolve(); return; }
      if (data.request !== inflight?.request || data.revision !== inflight?.revision) return;
      events.push({type: data.type, revision: data.revision, request: data.request, at: performance.now()});
      if (data.type === 'processing') return;
      const task = inflight;
      inflight = undefined;
      if (data.revision !== revision) {
        events.push({type: 'stale', revision: data.revision, request: data.request, at: performance.now()});
        task.resolve(null);
      } else if (data.type === 'error') task.reject(Error(data.error));
      else task.resolve({result: data.result, receiveMs: performance.timeOrigin + performance.now() - data.sentAt});
    };
  });
  return workerReady;
}

function fit(bounds) {
  camera = {x: 11, y: 11, scale: Math.min(1, (canvas.clientWidth - 22) / bounds[0],
    (canvas.clientHeight - 22) / bounds[1])};
  draw.camera(camera);
}

async function open(name, mode, options = {}) {
  // At most one fetch and one Worker task. Superseding a W task terminates it.
  // The stale probe keeps one old job alive while a small M view replaces it.
  const keepSupersededTask = options.keepWorker && mode === 'M';
  invalidate(!keepSupersededTask && Boolean(inflight || settleReady));
  const controller = new AbortController();
  fetching = controller;
  const rev = revision, id = ++request;
  const started = performance.now(), ms = {};
  const level = options.level ?? (['FULL', 'OVERVIEW'].includes(name) ? 0 : 2);
  const kind = name === 'FULL' ? 'prepared' : name === 'OVERVIEW' ? 'overview' : 'payload';
  const nextView = {...view, ...options.view, level};
  status.value = 'Подготовка';
  try {
    const response = await fetch('./data/' + name + '.json', {signal: controller.signal});
    if (!response.ok) throw Error(response.statusText);
    const bytes = await response.arrayBuffer();
    const inputBytes = bytes.byteLength;
    ms.fetch = performance.now() - started;
    if (rev !== revision) return {discarded: true};
    fetching = undefined;
    const prepareStart = performance.now();
    const probe = options.probe ? exercise(options.probe) : null;
    let result;
    if (mode === 'W') {
      await ensureWorker();
      if (rev !== revision) return {discarded: true};
      ms.workerReady = performance.now() - prepareStart;
      const response = await new Promise((resolve, reject) => {
        inflight = {resolve, reject, request: id, revision: rev};
        const sendStart = performance.now();
        worker.postMessage({bytes, kind, view: nextView, request: id, revision: rev}, [bytes]);
        ms.send = performance.now() - sendStart;
      });
      if (!response || rev !== revision) return {discarded: true};
      ({result, receiveMs: ms.receiveAndClone} = response);
    } else result = prepareView(bytes, kind, nextView);
    ms.prepareWall = performance.now() - prepareStart;
    const applied = performance.now();
    current = {...result, name, revision: rev};
    picked = null;
    selection.value = resolved.value = '';
    draw.selection(null);
    fit(result.bounds);
    draw.render(result.shapes);
    draw.submit();
    ms.applyAndDraw = performance.now() - applied;
    await frame();
    if (rev !== revision) return {discarded: true};
    status.value = name;
    const ready = performance.now();
    return {...ms, ...result.ms, wall: ready - started, started, inputBytes, ready,
      control: probe ? await probe : undefined,
      entries: result.entries, indexBytes: result.indexBytes, shapes: result.shapes.length,
      members: result.members.length, revision: rev};
  } catch (error) {
    if (rev !== revision && error.name === 'AbortError') return {discarded: true};
    if (rev === revision) status.value = String(error);
    throw error;
  } finally {
    if (fetching === controller) fetching = undefined;
  }
}

async function cancel() {
  const started = performance.now();
  invalidate(true);
  status.value = 'Отменено';
  events.push({type: 'terminate', revision, at: performance.now()});
  await frame();
  return performance.now() - started;
}

function useSelection(event) {
  if (!current) return;
  const start = performance.now(), rect = canvas.getBoundingClientRect();
  const x = (event.clientX - rect.x - camera.x) / camera.scale;
  const y = (event.clientY - rect.y - camera.y) / camera.scale;
  const stats = {candidates: 0};
  const hit = lookup(current.shapes, current.index, x, y, stats);
  const query = performance.now() - start;
  picked = hit;
  selection.value = JSON.stringify(hit);
  frame().then(() => clicks.push({hit, x, y, query, ...stats, entry: start - event.timeStamp,
    wall: performance.now() - event.timeStamp}));
}
canvas.addEventListener('pointerup', useSelection);

async function reveal(mode) {
  if (current?.name !== 'OVERVIEW' || !picked) return null;
  const started = performance.now();
  const before = picked;
  const area = before.type === 'route-group' ? before.area :
    current.areas[current.members.indexOf(before.ref?.entity_id)];
  if (area === undefined) return null;
  const result = await open('group-' + area, mode);
  if (!result.discarded && before.type === 'route-group') {
    const route = current.shapes.find(shape => shape.kind === 'route' && shape.id === before.route);
    if (!route) throw Error('Route missing from its verified scope');
    picked = route.pick;
    resolved.value = JSON.stringify(picked.cables);
    await frame();
    if (result.revision !== revision) return {discarded: true};
    return {...result, route: before.route, cables: route.pick.cables, routeDetailWall: performance.now() - started};
  }
  return result;
}

function independent(node, event, apply) {
  const start = performance.now();
  apply();
  const value = node.value ?? node.getAttribute('aria-expanded');
  const handler = performance.now() - start;
  frame().then(() => controls.push({value, at: start, handler,
    wall: performance.now() - event.timeStamp}));
}
function exercise(i) {
  const scheduled = performance.now();
  return new Promise(resolve => setTimeout(async () => {
    const entered = performance.now();
    const filter = $('#filter'), toggle = $('#toggle');
    const value = i % 2 ? 'AREA' : 'FOCUS';
    const expanded = toggle.getAttribute('aria-expanded') === 'true';
    filter.value = value;
    filter.dispatchEvent(new Event('input'));
    toggle.click();
    await frame();
    const painted = performance.now();
    const rows = [...$('#table').rows].filter(row => !row.hidden).map(row => row.textContent);
    resolve({delay: entered - scheduled, wall: painted - scheduled, entered, painted,
      correct: rows.join() === value && (toggle.getAttribute('aria-expanded') === 'true') !== expanded});
  }, 0));
}
$('#filter').oninput = event => independent(event.target, event, () => {
  const value = event.target.value.toLowerCase();
  for (const row of $('#table').rows) row.hidden = !row.textContent.toLowerCase().includes(value);
});
$('#toggle').onclick = event => independent(event.target, event, () => {
  const table = $('#table');
  table.hidden = !table.hidden;
  event.target.setAttribute('aria-expanded', String(!table.hidden));
});
const guarded = fn => () => fn().catch(error => { status.value = String(error); });
$('#open').onclick = guarded(() => open($('#scene').value, $('#mode').value));
$('#cancel').onclick = cancel;
$('#reveal').onclick = guarded(() => reveal($('#mode').value));

window.compute = {
  open, cancel, reveal, exercise,
  position(x, y, scale = 1) {
    camera = {x: Math.round(canvas.clientWidth / 2) - x * scale,
      y: Math.round(canvas.clientHeight / 2) - y * scale, scale};
    draw.camera(camera);
    draw.submit();
    const rect = canvas.getBoundingClientRect();
    return {x: rect.x + Math.round(rect.width / 2), y: rect.y + Math.round(rect.height / 2)};
  },
  move(dx, dy) {
    camera.x += dx;
    camera.y += dy;
    draw.camera(camera);
    draw.submit();
  },
  choose(x, y) { return lookup(current.shapes, current.index, x, y); },
  primitives: () => current.shapes,
  read: () => ({name: current?.name, revision: current?.revision, events, tasks, clicks, controls,
    status: status.value, heap: performance.memory?.usedJSHeapSize ?? null}),
  reset: () => { events = []; tasks = []; clicks = []; controls = []; },
  close: () => { invalidate(true); current = undefined; draw.render([]); draw.submit(); },
};
