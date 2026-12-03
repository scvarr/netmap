import { prepare, visible, selectionOverlay, lod, zoomFor } from './scene.mjs';
import { index } from './hit.mjs';
import { renderer } from './svg.mjs';

const $ = id => document.getElementById(id);
const svg = $('map');
const areas = {SMALL: 0, MEDIUM: 1, PORT_HEAVY: 2, AB: 2, ABC: 2, ABCD: 2};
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
$('language').onchange = e => { language = e.target.value; translate(); drawSelection(); };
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

let scene, draw, hit, area, selected, routeChoices, cable, drag, pointerApplied;
let primitives = [];
let face = 'FRONT', temporary = false, revision = 0, committed = 0, layoutCount = 0, routingCount = 0, cameraChanges = 0;
let camera = {x: 0, y: 0, zoom: 1, scale: 1};
let baseScale = 1;
let timing = {};
const tasks = [];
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
  phase('rendererBuild', () => draw.render(primitives));
  timing.structureAt = performance.now();
  hit = phase('index', () => index(primitives));
  draw.camera(camera);
  drawSelection();
}

function reset() {
  const {width, height} = svg.getBoundingClientRect();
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
  if (previous !== lod(zoom)) view();
  else draw.camera(camera);
}

function showSelection(selection) {
  selected = selection;
  $('selected').value = selection ? JSON.stringify(selection) : '';
  drawSelection();
}

function drawSelection() {
  const overlay = selectionOverlay(primitives, selected);
  draw?.selection(overlay);
  const hidden = !overlay && ['object', 'point', 'module'].includes(selected?.type);
  $('selection-context').value = hidden ? messages[language].hidden : '';
}

function select(selection) {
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
}

async function load(name, mode = 'B', source) {
  const ticket = ++revision;
  const start = performance.now();
  const response = source === undefined ? await fetch(`./data/${name}-${mode}.json`) : null;
  if (response && !response.ok) throw Error(`Fixture HTTP ${response.status}`);
  const raw = source === undefined ? await response.text() : await source;
  if (ticket !== revision) return {stale: true};
  timing = {start, receive: performance.now() - start};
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
  select(null);
  phase('cameraSetup', reset);
  draw = phase('rendererInit', () => renderer(svg));
  view();
  $('status').value = messages[language].ready;
  committed++;
  const result = {...timing, membership: scene.members};
  result.firstRafAt = await new Promise(resolve => requestAnimationFrame(() => resolve(performance.now())));
  return result;
}

function local(e) {
  const rect = svg.getBoundingClientRect();
  return {x: e.clientX - rect.x, y: e.clientY - rect.y};
}
svg.onpointerdown = e => {
  if (!scene || e.button !== 0) return;
  const {x, y} = local(e);
  drag = {x, y, startX: x, startY: y, moved: false};
  svg.setPointerCapture(e.pointerId);
};
svg.onpointermove = e => {
  if (!drag) return;
  const {x, y} = local(e);
  camera.x += x - drag.x;
  camera.y += y - drag.y;
  drag.moved ||= Math.hypot(x - drag.startX, y - drag.startY) >= 3;
  drag.x = x;
  drag.y = y;
  cameraChanges++;
  draw.camera(camera);
};
svg.onpointerup = e => {
  if (!drag) return;
  const {x, y} = local(e);
  if (!drag.moved && Math.hypot(x - drag.startX, y - drag.startY) < 3) {
    const selection = hit((x - camera.x) / camera.scale, (y - camera.y) / camera.scale);
    if (selection?.type !== 'cable' || selection.ref.entity_id !== cable) {
      select(selection);
      pointerApplied = {eventAt: e.timeStamp, appliedAt: performance.now()};
    }
  }
  drag = undefined;
};
svg.onpointercancel = () => { drag = undefined; };
svg.addEventListener('wheel', e => {
  e.preventDefault();
  const {x, y} = local(e);
  cameraTo(camera.zoom * Math.exp(-e.deltaY * .002), x, y);
}, {passive: false});
function centerZoom(factor) {
  const {width, height} = svg.getBoundingClientRect();
  cameraTo(camera.zoom * factor, width / 2, height / 2);
}
$('zoom-in').onclick = () => centerZoom(1.25);
$('zoom-out').onclick = () => centerZoom(.8);
svg.onkeydown = e => {
  if (e.key === '+' || e.key === '=') centerZoom(1.25);
  if (e.key === '-') centerZoom(.8);
  if (e.key === 'Escape') select(null);
};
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
  load, timing: () => timing, state: () => ({area, selected, face, temporary, committed, pointerApplied, version: scene?.version, membership: scene?.members,
    camera, level: lod(camera.zoom), layoutCount, routingCount, cameraChanges, tasks}),
};
const params = new URLSearchParams(location.search);
if (!params.has('manual')) load(params.get('area') ?? 'AB').catch(error => { $('status').value = error.message; });
