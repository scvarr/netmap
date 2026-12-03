import { prepare, visible, selectionOverlay, lod, zoomFor } from './scene.mjs';
import { index } from './hit.mjs';
import { renderer as svgRenderer } from './svg.mjs';
import { renderer as canvasRenderer } from './canvas.mjs';

const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
const requestedMode = params.get('renderer');
const gpuMode = ['R3', 'R4'].includes(requestedMode);
const canvasMode = requestedMode === 'R2' || gpuMode;
const renderer = canvasMode ? canvasRenderer : svgRenderer;
const svgTemplate = $('map').cloneNode(false);
let map = $('map');
if (canvasMode) {
  const canvas = document.createElement('canvas');
  for (const {name, value} of map.attributes) canvas.setAttribute(name, value);
  map.replaceWith(canvas);
  map = canvas;
  document.title = document.querySelector('h1').textContent = gpuMode ? `TECH-01 · PixiJS ${requestedMode} reference` : 'TECH-01 · Canvas 2D reference';
}
const areas = {SMALL: 0, MEDIUM: 1, PORT_HEAVY: 2, AB: 2, ABC: 2, ABCD: 2,
  ...(params.has('c2') ? {MEDIUM_BASE: 1, LARGE_FOCUS: 2, LARGE_OVERVIEW: 0} : {})};
const c2 = params.has('c2');
const fallbackOption = params.get('fallback');
const fallback = ['R1', 'R2'].includes(fallbackOption) ? fallbackOption : null;
let activeMode = gpuMode ? requestedMode : canvasMode ? 'R2' : 'R1';
const backendEvents = [];
/** @satisfies {Record<'ru' | 'en', Record<'area' | 'reveal' | 'reset' | 'filter' | 'table' | 'note' | 'save' | 'ready' | 'hidden', string>>} */ const messages = {
  ru: {area: 'Область', reveal: 'Временно раскрыть', reset: 'Сброс камеры', filter: 'Фильтр', table: 'Контрольные строки', note: 'Заметка', save: 'Сохранить', ready: 'Готово', hidden: 'Выбранный элемент скрыт на этой стороне или при этом масштабе'},
  en: {area: 'Area', reveal: 'Temporary reveal', reset: 'Reset camera', filter: 'Filter', table: 'Control rows', note: 'Note', save: 'Save', ready: 'Ready', hidden: 'Selection is hidden on this face or at this zoom'},
};
let language = 'ru';
function translate() {
  const t = messages[language];
  document.documentElement.lang = language;
  for (const [id, key] of Object.entries({'area-label': 'area', reveal: 'reveal', reset: 'reset',
    'filter-label': 'filter', 'table-caption': 'table', 'note-label': 'note', save: 'save'})) $(id).textContent = t[key];
}
translate();
$('language').onchange = e => { language = e.target.value; translate(); drawSelection(); submit(); };
for (const name of Object.keys(areas)) $('area').append(new Option(name));
const rows = Array.from({length: 100}, (_, i) => String(i + 1).padStart(3, '0'));
function filter() {
  $('rows').replaceChildren(...rows.filter(row => row.includes($('filter').value)).map(row => {
    const tr = document.createElement('tr');
    const td = tr.insertCell();
    td.textContent = row;
    return tr;
  }));
}
filter();
$('filter').oninput = filter;
$('form').onsubmit = e => { e.preventDefault(); $('saved').value = $('note').value; };

let scene, draw, hit, area, selected, overlay, appliedAt, routeChoices, cable, drag, pointerApplied;
let primitives = [];
let face = 'FRONT', temporary = false, revision = 0, committed = 0, layoutCount = 0, routingCount = 0, cameraChanges = 0;
let camera = {x: 0, y: 0, zoom: 1, scale: 1};
let baseScale = 1;
let timing = {};
let gpuInit;
const motionSubmission = {count: 0, ms: 0};
const tasks = [];
const lodTiming = [];
new PerformanceObserver(list => tasks.push(...list.getEntries().map(e => e.toJSON())))
  .observe({type: 'longtask', buffered: true});

function phase(name, fn) {
  const start = performance.now();
  const result = fn();
  timing[name] = (timing[name] ?? 0) + performance.now() - start;
  return result;
}

function view() {
  const options = {face, temporary, level: lod(camera.zoom), cable};
  primitives = phase('visibility', () => visible(scene, options));
  phase('rendererStage', () => draw.render(primitives));
  hit = phase('index', () => index(primitives));
  phase('renderSubmission', () => {
    draw.camera(camera);
    drawSelection();
    submit();
  });
  timing.structureAt = performance.now();
}

function submit() {
  draw?.submit?.();
}

function moveCamera(update) {
  const start = performance.now();
  if (update) {
    const before = {...timing};
    view();
    if (c2) lodTiming.push({level: lod(camera.zoom), count: primitives.length,
      indexMs: timing.index - (before.index ?? 0),
      stageMs: timing.rendererStage - (before.rendererStage ?? 0),
      submitMs: timing.renderSubmission - (before.renderSubmission ?? 0)});
  } else {
    draw.camera(camera);
    submit();
  }
  motionSubmission.count++;
  motionSubmission.ms += performance.now() - start;
}

function reset() {
  const {width, height} = map.getBoundingClientRect();
  const zoom = zoomFor[areas[area]];
  baseScale = Math.min((width - 22) / scene.bounds[0], (height - 22) / scene.bounds[1]) / zoom;
  camera = {x: 11, y: 11, zoom, scale: baseScale * zoom};
}

function cameraTo(zoom, x, y) {
  if (!scene) return;
  const previous = lod(camera.zoom);
  zoom = Math.max(.45, Math.min(7, zoom));
  const ratio = zoom / camera.zoom;
  camera = {x: x + (camera.x - x) * ratio, y: y + (camera.y - y) * ratio, scale: baseScale * zoom, zoom};
  cameraChanges++;
  moveCamera(previous !== lod(zoom));
}

function showSelection(selection) {
  selected = selection;
  $('selected').value = selection ? JSON.stringify(selection) : '';
  appliedAt = performance.now();
  drawSelection();
}

function drawSelection() {
  overlay = selectionOverlay(primitives, selected);
  draw?.selection(overlay);
  const hidden = !overlay && ['object', 'point', 'module'].includes(selected?.type);
  $('selection-context').value = hidden ? messages[language].hidden : '';
}

function select(selection, render = true) {
  if (cable) { cable = undefined; view(); }
  showSelection(selection);
  $('choices').replaceChildren();
  routeChoices = selection?.type === 'route' ? selection.cables : [];
  for (const ref of routeChoices) {
    const button = document.createElement('button');
    button.dataset.cable = ref.entity_id;
    button.textContent = scene.shapes.find(shape => shape.kind === 'route' &&
      shape.cables.some(item => item.ref.entity_id === ref.entity_id)).cables
      .find(item => item.ref.entity_id === ref.entity_id).label;
    button.onclick = () => {
      if (!routeChoices.some(candidate => candidate.entity_id === ref.entity_id)) return;
      cable = ref.entity_id;
      showSelection({type: 'cable', ref});
      view();
    };
    $('choices').append(button);
  }
  if (render) submit();
}

async function load(name, mode = 'B', source) {
  const ticket = ++revision;
  const start = performance.now();
  const response = source === undefined ? await fetch(`./data/${name}-${mode}.json`) : null;
  if (response && !response.ok) throw Error(`Fixture HTTP ${response.status}`);
  const raw = source === undefined ? await response.text() : await source;
  if (ticket !== revision) return {stale: true};
  let gpuDraw;
  let gpuPhases;
  if (!gpuMode || draw || activeMode !== requestedMode) timing = {start, receive: performance.now() - start};
  else {
    const receive = performance.now() - start;
    gpuInit ??= (async () => {
      const beforeImport = performance.now();
      const {pixiRenderer} = await import('./pixi.mjs');
      const phases = {gpuModule: performance.now() - beforeImport};
      const adapter = await pixiRenderer(map, requestedMode, phases,
        (key, ms) => { timing[key] = (timing[key] ?? 0) + ms; },
        reason => { if (draw === adapter) switchBackend(reason); });
      return {adapter, phases};
    })();
    try {
      ({adapter: gpuDraw, phases: gpuPhases} = await gpuInit);
    } catch (error) {
      if (ticket !== revision) return {stale: true};
      if (!fallback) throw error;
      switchBackend(String(error));
    }
    if (ticket !== revision) return {stale: true};
    timing = {start, receive, ...gpuPhases};
  }
  const parsed = typeof raw === 'string' ? phase('parse', () => JSON.parse(raw)) : raw;
  scene = mode === 'A' ? parsed : prepare(parsed, (stage, ms) => { timing[stage] = ms; });
  layoutCount += Number(mode === 'B');
  routingCount += Number(mode === 'B');
  area = name;
  $('area').value = name;
  face = 'FRONT';
  temporary = false;
  updateFaceControls();
  cable = undefined;
  pointerApplied = undefined;
  select(null, false);
  phase('cameraSetup', reset);
  if (gpuMode) draw ??= gpuDraw;
  else {
    draw?.dispose?.();
    draw = phase('rendererInit', () => renderer(map));
  }
  view();
  $('status').value = backendEvents.at(-1)?.reason ?? messages[language].ready;
  committed++;
  const result = {...timing, membership: scene.members};
  result.firstRafAt = await new Promise(resolve => requestAnimationFrame(() => resolve(performance.now())));
  return result;
}

function local(e) {
  const rect = map.getBoundingClientRect();
  return {x: e.clientX - rect.x, y: e.clientY - rect.y};
}
function bindSurface() {
  map.onpointerdown = e => {
    if (!scene || !draw || e.button !== 0) return;
    const {x, y} = local(e);
    drag = {x, y, startX: x, startY: y, moved: false};
    map.setPointerCapture(e.pointerId);
  };
  map.onpointermove = e => {
    if (!drag) return;
    const {x, y} = local(e);
    camera.x += x - drag.x;
    camera.y += y - drag.y;
    drag.moved ||= Math.hypot(x - drag.startX, y - drag.startY) >= 3;
    drag.x = x;
    drag.y = y;
    cameraChanges++;
    moveCamera(false);
  };
  map.onpointerup = e => {
    if (!drag) return;
    const {x, y} = local(e);
    if (!drag.moved && Math.hypot(x - drag.startX, y - drag.startY) < 3) {
      const selection = hit((x - camera.x) / camera.scale, (y - camera.y) / camera.scale);
      if (selection?.type !== 'cable' || selection.ref.entity_id !== cable) {
        select(selection);
        pointerApplied = {eventAt: e.timeStamp, appliedAt, submittedAt: performance.now()};
      }
    }
    drag = undefined;
  };
  map.onpointercancel = () => { drag = undefined; };
  map.onwheel = e => {
    e.preventDefault();
    const {x, y} = local(e);
    cameraTo(camera.zoom * Math.exp(-e.deltaY * .002), x, y);
  };
  function centerZoom(factor) {
    const {width, height} = map.getBoundingClientRect();
    cameraTo(camera.zoom * factor, width / 2, height / 2);
  }
  $('zoom-in').onclick = () => centerZoom(1.25);
  $('zoom-out').onclick = () => centerZoom(.8);
  map.onkeydown = e => {
    if (e.key === '+' || e.key === '=') centerZoom(1.25);
    if (e.key === '-') centerZoom(.8);
    if (e.key === 'Escape') select(null);
  };
}
bindSurface();

function switchBackend(reason) {
  if (!fallback) {
    $('status').value = reason;
    return;
  }
  const from = activeMode;
  releaseDraw();
  activeMode = fallback;
  if (fallback === 'R1') map.replaceWith(svgTemplate.cloneNode(false));
  else map.replaceWith(map.cloneNode(false));
  map = $('map');
  bindSurface();
  draw = fallback === 'R1' ? svgRenderer(map) : canvasRenderer(map);
  if (scene) view();
  backendEvents.push({from, to: activeMode, reason});
  document.title = document.querySelector('h1').textContent =
    `TECH-01 · ${activeMode === 'R1' ? 'SVG' : 'Canvas 2D'} (${from} → ${activeMode})`;
  $('status').value = reason;
}

function releaseDraw() {
  draw?.dispose?.();
  draw = undefined;
  gpuInit = undefined;
}

function unmount() {
  revision++;
  // A stale initialization can finish after the scene has been released.
  if (!draw) gpuInit?.then(({adapter}) => adapter.dispose()).catch(() => {});
  releaseDraw();
  if (gpuMode && activeMode === requestedMode) {
    map.replaceWith(map.cloneNode(false));
    map = $('map');
    map.width = map.height = 0;
    bindSurface();
  }
  scene = hit = area = selected = overlay = routeChoices = cable = drag = pointerApplied = undefined;
  primitives = [];
  lodTiming.length = 0;
  timing = {};
  $('choices').replaceChildren();
  $('selected').value = '';
  $('selection-context').value = '';
  $('area').value = '';
}

function updateFaceControls() {
  $('front').setAttribute('aria-pressed', face === 'FRONT');
  $('rear').setAttribute('aria-pressed', face === 'REAR');
  $('reveal').setAttribute('aria-pressed', temporary);
}
$('reset').onclick = () => { if (scene) { reset(); view(); } };
$('front').onclick = () => { if (scene) { face = 'FRONT'; temporary = false; updateFaceControls(); view(); } };
$('rear').onclick = () => { if (scene) { face = 'REAR'; temporary = false; updateFaceControls(); view(); } };
$('reveal').onclick = () => { if (scene) { temporary = !temporary; updateFaceControls(); view(); } };
$('area').onchange = e => load(e.target.value).catch(error => { $('status').value = error.message; });

window.lab = {
  graphics: () => ({primitives, overlay}),
  contextAttributes: () => draw?.contextAttributes?.() ?? null,
  ...(c2 ? {unmount, resources: () => ({primitives: primitives.length, dom: map.querySelectorAll('*').length,
    canvasBytes: map.localName === 'canvas' ? map.width * map.height * 4 : 0,
    ...draw?.resources?.()}), lose: () => draw?.lose?.()} : {}),
  load, timing: () => timing, state: () => ({area, selected, activeMode, backendEvents, cable, face, temporary, committed, pointerApplied, version: scene?.version, membership: scene?.members,
    camera, level: lod(camera.zoom), lodUpdates: lodTiming.length, lodTiming, layoutCount, routingCount, cameraChanges, motionSubmission, tasks}),
};
if (!params.has('manual')) load(params.get('area') ?? 'AB').catch(error => { $('status').value = error.message; });
