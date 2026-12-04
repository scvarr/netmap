import {renderer} from '../reference/canvas.mjs';
import {lod, selectionOverlay} from '../reference/scene.mjs';
import {prepareView} from '../compute/prepare.mjs';
import {lookup} from '../compute/spatial.mjs';

const $ = id => document.getElementById(id);
const canvas = document.querySelector('canvas');
const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
const now = () => performance.now();
const tasks = [], actions = [], api = [];
new PerformanceObserver(list => {
  for (const {startTime, duration} of list.getEntries()) tasks.push({startTime, duration});
}).observe({type: 'longtask'});

let draw, current, picked, camera, overlay, worker, job, revision = 0, request = 0;
let overviewState, lastArea, motionViews, activeRun, listeners, canvasEvents;
const motionSelection = new Map();
let onProcessing;
const options = () => ({face: $('face').value, temporary: $('temporary').checked,
  level: Number($('level').value), cable: $('cables').value});

function stopWorker() {
  worker?.terminate();
  worker = undefined;
  job?.finish(null);
  job = undefined;
}

function prepareInWorker(bytes, kind, view, ownerRevision, trace) {
  if (!worker) {
    const instance = new Worker(new URL('../compute/worker.mjs', import.meta.url), {type: 'module'});
    worker = instance;
    instance.onerror = event => {
      if (worker !== instance) return;
      job?.reject(Error(event.message || 'Не удалось запустить Worker'));
      stopWorker();
    };
    instance.onmessage = ({data}) => {
      if (worker !== instance || data.request !== job?.id || data.revision !== job?.revision) return;
      if (data.type === 'processing') {
        job.trace.processing = now();
        const notify = onProcessing;
        onProcessing = undefined;
        notify?.();
        return;
      }
      const {finish, reject, trace} = job;
      job = undefined;
      trace.completed = now();
      trace.sent = data.sentAt === undefined ? null : data.sentAt - performance.timeOrigin;
      trace.stale = data.revision !== revision;
      if (trace.stale) finish(null);
      else if (data.type === 'error') reject(Error(data.error));
      else finish(data.result);
    };
  }
  return new Promise((finish, reject) => {
    if (job) { reject(Error('Worker уже занят')); return; }
    job = {id: ++request, revision: ownerRevision, trace, finish, reject};
    trace.posted = now();
    worker.postMessage({bytes, kind, view, request, revision: ownerRevision}, [bytes]);
  });
}

async function replay(name) {
  const response = await fetch('./data/' + name + '.json');
  if (!response.ok) throw Error(response.statusText);
  return response.arrayBuffer();
}

async function readApi(path, body) {
  const started = now();
  const headers = {'X-NetMap-Perf-Measure': '1'};
  if (body) headers['Content-Type'] = 'application/json';
  const response = await fetch('/api' + path, {headers,
    ...(body ? {method: 'POST', body: JSON.stringify(body)} : {})});
  const bytes = await response.arrayBuffer();
  api.push({path, scope: body?.scope, layer: body?.layer, objectIds: body?.object_ids, status: response.status,
    sql: response.headers.get('X-NetMap-Perf-Sql-Queries'), bytes: bytes.byteLength, wall: now() - started});
  if (!response.ok) throw Error('HTTP ' + response.status + ' ' + path);
  return JSON.parse(new TextDecoder().decode(bytes));
}

async function input(name, source) {
  const bytes = await replay(name);
  if (source !== 'live' || !/^(group-\d+|AREA|FOCUS)$/.test(name)) return bytes;
  const snapshot = JSON.parse(new TextDecoder().decode(bytes));
  const response = await readApi('/v1/topology/projection', snapshot.query);
  return new TextEncoder().encode(JSON.stringify({scope: snapshot.scope, query: snapshot.query, response})).buffer;
}

function fitted(bounds) {
  return {x: 11, y: 11, scale: Math.min(1, (canvas.clientWidth - 22) / bounds[0],
    (canvas.clientHeight - 22) / bounds[1]), zoom: 1};
}

function paint() {
  let mark = selectionOverlay(current.shapes, picked);
  if (!mark && ['route', 'route-group', 'cable', 'continuation'].includes(picked?.type)) {
    const shape = current.shapes.find(shape => JSON.stringify(shape.pick) === JSON.stringify(picked));
    if (shape) mark = {kind: 'selection', ...(shape.points ? {points: shape.points} :
      {x: shape.x, y: shape.y, w: shape.w, h: shape.h})};
  }
  overlay = Boolean(mark);
  draw.selection(mark);
  draw.camera(camera);
  draw.submit();
}

function select(hit) {
  picked = hit;
  $('selection').value = hit ? JSON.stringify(hit) : '';
  const selector = $('cables');
  if (hit?.type === 'route') {
    selector.replaceChildren(new Option('—', ''), ...hit.cables.map(ref => new Option(ref.entity_id, ref.entity_id)));
  }
  paint();
}

function show(result, name, source, view, saved) {
  const same = current?.name === name;
  if (!draw) draw = renderer(canvas);
  camera = saved?.camera ?? (same ? camera : fitted(result.bounds));
  const selected = saved?.picked ?? (same ? picked : null);
  if (!same) $('cables').replaceChildren(new Option('—', ''));
  current = {...result, name, source, view};
  draw.render(result.shapes);
  select(selected);
}

async function open(name, source = 'replay', config = {}) {
  const started = now();
  const rev = ++revision;
  if (job && !config.keepJob) stopWorker();
  const kind = name === 'OVERVIEW' ? 'overview' : 'payload';
  const view = {...options(), ...(current?.name !== name ? {cable: ''} : {}), ...config.view};
  if (kind === 'overview') view.level = 0;
  const heavy = /^(MEDIUM|AREA|group-)/.test(name);
  const trace = {name, source, mode: heavy ? 'W' : 'M', started, revision: rev};
  $('status').value = 'Подготовка ' + name;
  try {
    const bytes = await input(name, source);
    trace.loaded = now();
    if (rev !== revision) return {...trace, discarded: true};
    const result = heavy ? await prepareInWorker(bytes, kind, view, rev, trace) : prepareView(bytes, kind, view);
    if (!result || rev !== revision) return {...trace, discarded: true};
    show(result, name, source, view, config.saved);
    trace.applied = now();
    await frame();
    if (rev !== revision) return {...trace, discarded: true};
    $('status').value = name + ' · ' + (kind === 'overview' ? 'offline' : source);
    return {...trace, ready: now(), phases: result.ms, shapes: result.shapes.length, indexBytes: result.indexBytes};
  } catch (error) {
    if (rev === revision) $('status').value = String(error);
    return {...trace, discarded: rev !== revision, error: String(error)};
  }
}

function listen() {
  if (canvasEvents) return;
  canvasEvents = new AbortController();
  const settings = {signal: canvasEvents.signal};
  let drag;
  canvas.addEventListener('pointerdown', event => {
    if (!current || event.button !== 0) return;
    drag = {x: event.clientX, y: event.clientY, moved: false};
    canvas.setPointerCapture(event.pointerId);
  }, settings);
  canvas.addEventListener('pointermove', event => {
    if (!current || !drag) return;
    const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
    if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 4) return;
    drag = {x: event.clientX, y: event.clientY, moved: true};
    camera = {...camera, x: camera.x + dx, y: camera.y + dy};
    paint();
  }, settings);
  canvas.addEventListener('pointercancel', () => { drag = undefined; }, settings);
  canvas.addEventListener('pointerup', event => {
    const moved = drag?.moved;
    drag = undefined;
    if (!current || moved || event.button !== 0) return;
    const rect = canvas.getBoundingClientRect();
    const x = (event.clientX - rect.x - camera.x) / camera.scale;
    const y = (event.clientY - rect.y - camera.y) / camera.scale;
    select(lookup(current.shapes, current.index, x, y));
    if (motionViews) motionSelection.set(current.name, picked);
    lastPick = {x, y, picked, overlay, trusted: event.isTrusted, entered: now()};
  }, settings);
  canvas.addEventListener('wheel', event => {
    if (!current) return;
    event.preventDefault();
    const rect = canvas.getBoundingClientRect();
    const x = event.clientX - rect.x, y = event.clientY - rect.y;
    const zoom = Math.min(120, Math.max(.3, camera.zoom * Math.exp(-event.deltaY * .002)));
    const ratio = zoom / camera.zoom;
    camera = {x: x + (camera.x - x) * ratio, y: y + (camera.y - y) * ratio,
      scale: camera.scale * ratio, zoom};
    paint();
  }, {...settings, passive: false});
  listeners = 5;
}

let lastPick;
function position(x, y, scale = 1) {
  const rect = canvas.getBoundingClientRect();
  const cx = Math.floor(rect.width / 2), cy = Math.floor(rect.height / 2);
  camera = {x: cx - x * scale, y: cy - y * scale, scale, zoom: camera.zoom};
  paint();
  return {x: rect.x + cx, y: rect.y + cy};
}

async function overview() {
  listen();
  return open('OVERVIEW', 'replay', {saved: current?.name === 'OVERVIEW' ? undefined : overviewState});
}

async function area(source) {
  if (current?.name !== 'OVERVIEW' || !picked) return null;
  const group = picked.type === 'route-group' ? picked.area :
    current.areas[current.members.indexOf(picked.ref?.entity_id)];
  if (group === undefined) return null;
  const routeId = picked.route;
  overviewState = {picked, camera};
  const result = await open('group-' + group, source);
  if (!result.ready) return result;
  lastArea = current.members;
  if (routeId) select(current.shapes.find(shape => shape.id === routeId)?.pick ?? null);
  await frame();
  if (result.revision !== revision) return {...result, discarded: true};
  return {...result, group, picked, interactionReady: now()};
}

async function focus(source) {
  const ownerRevision = revision;
  const replayBytes = await replay('FOCUS');
  if (ownerRevision !== revision) return {discarded: true};
  const ids = JSON.parse(new TextDecoder().decode(replayBytes)).query.scope.include_entities.map(ref => ref.entity_id);
  if (!lastArea || !ids.every(id => lastArea.includes(id))) {
    $('status').value = 'FOCUS вне раскрытой области';
    return {error: $('status').value};
  }
  const result = await open('FOCUS', source);
  if (result.ready && source === 'live') {
    const extras = await Promise.allSettled([
      readApi('/v1/topology/physical-objects/' + ids[0]),
      readApi('/lab/inventory/occupancy', {object_ids: ids}),
    ]);
    result.details = extras.map(item => item.status === 'fulfilled' ? item.value : {error: String(item.reason)});
    result.detailsReady = now();
  }
  return result;
}

function cancel() {
  ++revision;
  stopWorker();
  $('status').value = 'Отменено';
  return frame();
}

function release() {
  ++revision;
  stopWorker();
  draw?.dispose();
  canvasEvents?.abort();
  draw = current = camera = picked = overviewState = lastArea = motionViews = canvasEvents = lastPick = undefined;
  overlay = false;
  motionSelection.clear();
  onProcessing = undefined;
  listeners = 0;
  $('selection').value = '';
  $('cables').replaceChildren(new Option('—', ''));
  $('status').value = '';
}

function independent(kind, event, apply) {
  const entered = now();
  const value = apply();
  const workerJob = job?.trace;
  const row = {kind, value, trusted: event.isTrusted, input: event.timeStamp, entered, state: now(),
    jobPosted: workerJob?.posted ?? null};
  actions.push(row);
  frame().then(() => { row.observed = now(); row.jobCompleted = workerJob?.completed ?? null; });
}

for (const [id, label] of [['row-a', 'AREA'], ['row-f', 'FOCUS']]) {
  $(id).onclick = event => independent('table', event, () => ($('row').value = label));
}
$('filter').oninput = event => independent('filter', event, () => {
  const value = event.target.value.toUpperCase();
  for (const row of document.querySelectorAll('tr')) row.hidden = !row.textContent.includes(value);
  return [...document.querySelectorAll('tr:not([hidden])')].map(row => row.textContent);
});
$('note').oninput = event => independent('form', event, () => ($('note-echo').value = event.target.value));
for (const id of ['rows', 'notes']) {
  $(id).onclick = event => independent('tab', event, () => {
    for (const tab of ['rows', 'notes']) {
      $(tab).setAttribute('aria-pressed', String(tab === id));
      $(tab + '-panel').hidden = tab !== id;
    }
    return id;
  });
}

$('overview').onclick = overview;
$('area').onclick = () => area($('source').value);
$('focus').onclick = () => focus($('source').value);
$('cancel').onclick = cancel;
for (const id of ['face', 'temporary', 'level', 'cables']) {
  $(id).onchange = () => current && open(current.name, current.source);
}

async function background(plan, duration) {
  const inputs = await Promise.all([...new Set(plan)].map(async name => [name, await replay(name)]));
  const files = new Map(inputs);
  const started = now(), jobs = [], rev = ++revision;
  activeRun = {started, jobs};
  for (let i = 0; now() - started < duration && rev === revision; i++) {
    const name = plan[i % plan.length], trace = {name};
    jobs.push(trace);
    const result = await prepareInWorker(files.get(name).slice(0), 'payload',
      {face: 'FRONT', temporary: false, level: 2}, rev, trace);
    if (!result) break;
    trace.phases = result.ms;
    trace.shapes = result.shapes.length;
  }
  activeRun.finished = now();
  return activeRun;
}

async function prepareMotion(name) {
  release();
  listen();
  const compact = name === 'OVERVIEW';
  const rev = revision;
  const views = [];
  for (let level = 0; level < 3; level++) {
    const source = compact ? (level ? 'group-5' : 'OVERVIEW') : name;
    const view = {face: 'FRONT', temporary: false, level};
    const bytes = await replay(source);
    const result = compact && !level ? prepareView(bytes, 'overview', view) :
      await prepareInWorker(bytes, 'payload', view, rev, {});
    views.push({result, source, view});
  }
  motionViews = views;
}

async function motion(duration) {
  const start = now(), samples = [];
  let previous = -1;
  while (now() - start < duration) {
    const callback = await new Promise(resolve => requestAnimationFrame(resolve));
    const phase = (callback - start) / 1800;
    const zoom = 1 + 1.25 * (1 - Math.cos(phase * Math.PI)) / 2;
    const level = lod(zoom);
    const {result, source, view} = motionViews[level];
    if (level !== previous) {
      show(result, source, 'replay', view, {picked: motionSelection.get(source)});
      previous = level;
    }
    const base = fitted(result.bounds);
    camera = {...base, zoom, scale: base.scale * zoom, x: base.x + Math.sin(phase) * 55};
    paint();
    samples.push({callback, submitted: now(), level, zoom, source});
  }
  return {samples, duration: now() - start};
}
window.integrated = {
  open: (...args) => { listen(); return open(...args); }, overview, area, focus, cancel, release,
  position, background, prepareMotion, motion,
  processing: () => new Promise(resolve => { onProcessing = resolve; }),
  state: () => ({name: current?.name, camera, picked, overlay, lastPick, activeRun: activeRun &&
    {started: activeRun.started, finished: activeRun.finished}, heap: performance.memory?.usedJSHeapSize ?? null,
    scenes: Number(Boolean(current)), indexBytes: current?.indexBytes ?? 0, worker: Number(Boolean(worker)),
    jobs: Number(Boolean(job)), listeners: listeners ?? 0, context: draw?.contextAttributes()}),
  shapes: () => current?.shapes,
  telemetry: () => ({tasks, actions, api}),
};
