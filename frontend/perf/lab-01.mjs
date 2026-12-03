// Real Chromium, on the DEV host. Run with node from the repository root.
import { chromium } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';

const [fixturePath, outputPath, scenario = 'reload', profile = 'DEV', scope = 'OVERVIEW'] = process.argv.slice(2);
const fixture = JSON.parse(readFileSync(fixturePath, 'utf8').replace(/^\uFEFF/, ''));
const baseURL = 'http://127.0.0.1:15101';
const map = `/map?map=${fixture.maps[scope]}&view=physical`;
const width = Number(process.env.LAB_VIEWPORT_WIDTH ?? 1920);
const height = Number(process.env.LAB_VIEWPORT_HEIGHT ?? 1080);
const latency = Number(process.env.LAB_LATENCY_MS ?? 0);
const timeout = 20_000;
const seriesBudget = Number(process.env.LAB_BROWSER_SERIES_BUDGET_MS ?? 180_000);
if (!Number.isFinite(seriesBudget) || seriesBudget <= 0) throw new Error('Invalid LAB_BROWSER_SERIES_BUDGET_MS');
let browser;
let records;

function emit(data) {
  appendFileSync(outputPath, JSON.stringify({ fixture: fixture.fixture_rows_sha256, profile, scope, scenario, ...data }) + '\n');
}

function diagnosticUrl(value) {
  if (!value) return value;
  return value.startsWith(`${baseURL}/`) || value === 'about:blank' ? value : '[external browser resource]';
}

async function open() {
  browser = await chromium.launch({
    headless: false,
    args: profile === 'LIMITED-EMU' ? ['--disable-gpu'] : [],
  });
  const context = await browser.newContext({ baseURL, viewport: { width, height }, locale: 'ru-RU' });
  await context.addInitScript(() => {
    window.__NETMAP_PERF__ = true;
    performance.setResourceTimingBufferSize(10000);
    window.labLongTasks = [];
    new PerformanceObserver((list) => window.labLongTasks.push(...list.getEntries().map((entry) => entry.toJSON())))
      .observe({ type: 'longtask', buffered: true });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(timeout);
  const cdp = await context.newCDPSession(page);
  if (profile !== 'DEV') await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  if (latency) {
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false, latency, downloadThroughput: -1, uploadThroughput: -1,
    });
  }
  records = { api: [], requests: [], errors: [] };
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.origin !== baseURL || !url.pathname.startsWith('/api/')) return;
    const projection = url.pathname.endsWith('/projection') ? request.postDataJSON() : undefined;
    records.requests.push({ path: url.pathname + url.search, method: request.method(),
      layer: projection?.layer, scopeSize: projection?.scope?.include_entities?.length });
  });
  page.on('response', (response) => {
    const url = new URL(response.url());
    if (url.origin !== baseURL || !url.pathname.startsWith('/api/')) return;
    const request = response.request();
    const entry = { path: url.pathname + url.search, method: request.method(), status: response.status(), timing: request.timing() };
    if (url.pathname.endsWith('/projection')) {
      const requestBody = request.postDataJSON();
      entry.layer = requestBody.layer;
      entry.scopeSize = requestBody.scope?.include_entities?.length;
    }
    records.api.push(entry);
  });
  page.on('requestfailed', (request) => records.errors.push({ url: diagnosticUrl(request.url()), error: request.failure()?.errorText }));
  page.on('pageerror', (error) => records.errors.push({ error: error.message }));
  const system = await browser.newBrowserCDPSession();
  const { gpu } = await system.send('SystemInfo.getInfo');
  emit({ environment: { chromium: browser.version(), width, height, addedBrowserLatencyMs: latency,
    gpu: { devices: gpu.devices, featureStatus: gpu.featureStatus } },
    protocol: { warmups: 5, operationTrials: 50, inputTrials: 100, coldLaunches: 5, motionRuns: 3, motionSeconds: 30,
      actionTimeoutMs: timeout, singleTrialBudgetMs: 12000, seriesBudgetMs: seriesBudget, failedTrialCutoff: 2,
      cpuThrottle: profile === 'DEV' ? 1 : 4, disableGpu: profile === 'LIMITED-EMU' } });
  await system.detach();
  return page;
}

const mapNodes = '.react-flow__node:has([data-connection-point-id])';
const portSelector = (id) => `span[data-connection-point-id="${id}"]`;

async function readPage(page) {
  return page.evaluate(() => ({
    url: location.href,
    dom: document.querySelectorAll('*').length,
    physicalNodes: document.querySelectorAll('.react-flow__node:has([data-connection-point-id])').length,
    anchors: document.querySelectorAll('span[data-connection-point-id]').length,
    edges: document.querySelectorAll('.react-flow__edge').length,
    svgElements: document.querySelectorAll('svg *').length,
    camera: document.querySelector('.react-flow__viewport')?.style.transform,
    viewport: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio },
    marks: performance.getEntriesByType('mark').filter((entry) => entry.name.startsWith('netmap:')).map((entry) => entry.toJSON()),
    measures: performance.getEntriesByType('measure').filter((entry) => entry.name.startsWith('netmap:')).map((entry) => entry.toJSON()),
    navigation: performance.getEntriesByType('navigation').map((entry) => entry.toJSON()),
    resources: performance.getEntriesByType('resource').filter((entry) => entry.name.startsWith(`${location.origin}/api/`)).map((entry) => entry.toJSON()),
    longTasks: window.labLongTasks,
  }));
}

async function ready(page) {
  await page.waitForFunction((wanted) => {
    const nodes = document.querySelectorAll('.react-flow__node:has([data-connection-point-id])');
    return nodes.length === wanted && performance.getEntriesByName('netmap:time-to-map').length > 0;
  }, fixture.memberships[scope], { timeout });
  return page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(performance.now())))));
}

async function run(page, name, index, phase, action) {
  records.api = [];
  records.requests = [];
  records.errors = [];
  const started = performance.now();
  try {
    const value = await action();
    const ms = performance.now() - started;
    emit({ action: name, index, phase, ms, ok: true, ...value, ...records });
    return ms;
  } catch (error) {
    const ms = performance.now() - started;
    const observed = await Promise.race([
      page.evaluate(() => ({ text: document.body.innerText.slice(0, 1200),
        nodes: document.querySelectorAll('.react-flow__node').length })).catch(() => null),
      new Promise((resolve) => setTimeout(() => resolve(null), 2000)),
    ]);
    emit({ action: name, index, phase, ok: false, ms, error: String(error).slice(0, 2000), observed, ...records });
    return null;
  }
}

async function repeat(page, name, count, action) {
  let failures = 0;
  const seriesStart = performance.now();
  for (let i = 0; i < count + 5; i++) {
    const ms = await run(page, name, i, i < 5 ? 'warmup' : 'measured', () => action(i));
    if (ms === null) failures++;
    if (failures === 2 || (ms !== null && ms >= 12000) || (i < count + 4 && performance.now() - seriesStart >= seriesBudget)) {
      emit({ action: name, cutoff: failures === 2 ? 'two failed trials'
        : (ms !== null && ms >= 12000) ? 'one successful trial >= 12 s' : `series time budget >= ${seriesBudget / 1000} s` });
      break;
    }
  }
}

async function screenshot(page, suffix) {
  if (!process.env.LAB_SCREENSHOTS) return;
  mkdirSync(process.env.LAB_SCREENSHOTS, { recursive: true });
  await page.screenshot({
    path: `${process.env.LAB_SCREENSHOTS}/${fixture.profile}-${scope}-${profile}-${width}x${height}-${suffix}.png`,
    timeout: 5000,
  }).catch((error) => emit({ action: 'screenshot', error: String(error) }));
}

async function diagnose(page, phase, action) {
  const cdp = await page.context().newCDPSession(page);
  const traceEvents = [];
  const traceNames = new Set(['RunTask', 'FunctionCall', 'EvaluateScript', 'V8.CompileCode', 'Layout',
    'UpdateLayoutTree', 'PrePaint', 'Paint', 'RasterTask', 'CompositeLayers', 'EventDispatch', 'ParseHTML']);
  await cdp.send('Profiler.enable');
  cdp.on('Tracing.dataCollected', ({ value }) => {
    for (const event of value) {
      if (traceNames.has(event.name) && event.ph === 'X') {
        traceEvents.push({ name: event.name, ts: event.ts, dur: event.dur, pid: event.pid, tid: event.tid });
      }
    }
  });
  await cdp.send('Tracing.start', { categories: 'devtools.timeline,disabled-by-default-devtools.timeline', transferMode: 'ReportEvents' });
  await cdp.send('Profiler.start');
  try {
    return await action();
  } finally {
    const cpu = await cdp.send('Profiler.stop');
    for (const node of cpu.profile.nodes) node.callFrame.url = diagnosticUrl(node.callFrame.url);
    const complete = new Promise((resolve) => cdp.once('Tracing.tracingComplete', resolve));
    await cdp.send('Tracing.end');
    await complete;
    emit({ action: 'cpu-profile', phase, profileData: cpu.profile, traceEvents });
    await cdp.detach();
  }
}

async function browserMemory() {
  const cdp = await browser.newBrowserCDPSession();
  try {
    const { processInfo } = await cdp.send('SystemInfo.getProcessInfo');
    const ids = processInfo.map((entry) => entry.id).filter(Number.isSafeInteger);
    if (!ids.length || process.platform !== 'win32') return null;
    const command = `Get-Process -Id ${ids.join(',')} -ErrorAction SilentlyContinue | Select-Object Id,WorkingSet64,PrivateMemorySize64 | ConvertTo-Json -Compress`;
    const memory = JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-Command', command],
      { encoding: 'utf8', windowsHide: true, timeout: 5000 }));
    return [memory].flat().map((entry) => ({ ...entry, type: processInfo.find((item) => item.id === entry.Id)?.type }));
  } catch (error) {
    emit({ action: 'memory', error: String(error) });
    return null;
  } finally {
    await cdp.detach();
  }
}

try {
  if (scenario === 'cold') {
    for (let i = 0; i < 5; i++) {
      const page = await open();
      await run(page, 'cold-reload', i, 'cold', async () => {
        await page.goto(map, { waitUntil: 'domcontentloaded', timeout });
        const readyFromNavigationMs = await ready(page);
        return { readyFromNavigationMs, ...await readPage(page) };
      });
      await browser.close();
    }
  } else {
    const page = await open();
    if (scenario === 'reload') {
      await repeat(page, 'warm-reload', 50, async (i) => {
        if (i === 0) await page.goto(map, { waitUntil: 'domcontentloaded', timeout });
        else await page.reload({ waitUntil: 'domcontentloaded', timeout });
        const readyFromNavigationMs = await ready(page);
        return { readyFromNavigationMs, ...await readPage(page) };
      });
      if (await page.locator(mapNodes).count()) await screenshot(page, 'reload');
    } else if (scenario === 'ui-cpu') {
      const table = page.locator('.catalog-table tbody');
      const uniqueLabel = `LAB-${fixture.seed}-0000`;
      await run(page, 'table-open-diagnostic', 0, 'diagnostic', () => diagnose(page, 'table-open', async () => {
        await page.goto('/infrastructure/objects', { waitUntil: 'domcontentloaded' });
        await table.getByText(uniqueLabel, { exact: true }).waitFor();
        return { rows: await table.locator('tr').count(), ...await readPage(page) };
      }));
      await run(page, 'table-filter-diagnostic', 0, 'diagnostic', () => diagnose(page, 'table-filter', async () => {
        await page.locator('.catalog-controls input').first().fill(uniqueLabel);
        await page.waitForFunction(() => document.querySelectorAll('.catalog-table tbody tr').length === 1);
        if (!(await table.getByText(uniqueLabel, { exact: true }).isVisible())) throw new Error('Wrong filtered object');
        return readPage(page);
      }));
      await run(page, 'form-open-diagnostic', 0, 'diagnostic', () => diagnose(page, 'form-open', async () => {
        await page.locator('a[href="/infrastructure/objects/new"]').click();
        await page.locator('.create-blueprint-table tbody button').first().click();
        const name = page.locator('.blueprint-create-form input').first();
        await name.fill('LAB-02C draft');
        if (await name.inputValue() !== 'LAB-02C draft') throw new Error('Form lost draft');
        return readPage(page);
      }));
    } else if (scenario === 'ui' || scenario === 'ui-form') {
      const loadCatalog = async () => {
        await page.goto('/infrastructure/objects', { waitUntil: 'domcontentloaded', timeout });
        await page.locator('.catalog-table tbody tr').first().waitFor();
        return { rows: await page.locator('.catalog-table tbody tr').count(), ...await readPage(page) };
      };
      const filter = page.locator('.catalog-controls input').first();
      if (scenario === 'ui') {
        await repeat(page, 'table-navigation', 50, loadCatalog);
        await repeat(page, 'table-filter-input', 100, async (i) => {
          const label = `LAB-${fixture.seed}-${i % 2 ? '0000' : '0001'}`;
          await filter.fill(label);
          const table = page.locator('.catalog-table tbody');
          await table.getByText(label, { exact: true }).waitFor();
          if (await table.locator('tr').count() !== 1) throw new Error('Filter did not resolve to exactly one row');
          return { label, rows: 1 };
        });
        await screenshot(page, 'table');
        await run(page, 'cable-tab', 0, 'probe', async () => {
          await filter.fill('');
          await page.getByRole('tab', { name: /кабел/i }).click();
          await page.locator('.catalog-table tbody').getByText(`LAB-${fixture.seed}-C00000`, { exact: true }).waitFor();
          return { rows: await page.locator('.catalog-table tbody tr').count(), ...await readPage(page) };
        });
      } else {
        await run(page, 'form-setup-catalog', 0, 'setup', loadCatalog);
      }
      const create = page.locator('a[href="/infrastructure/objects/new"]');
      if (!(await create.isVisible())) await page.getByRole('tab', { name: /оборудован/i }).click();
      const filterBefore = `LAB-${fixture.seed}-0000`;
      await filter.fill(filterBefore);
      const opened = await run(page, 'open-create-form', 0, 'probe', async () => {
        await create.click();
        await page.locator('.create-blueprint-table tbody button').first().click();
        const name = page.locator('.blueprint-create-form input').first();
        await name.waitFor();
        if (!(await name.evaluate((input) => document.activeElement === input))) throw new Error('Name field did not receive focus');
        return readPage(page);
      });
      if (await page.locator('.blueprint-create-form input').first().isVisible()) {
        const name = page.locator('.blueprint-create-form input').first();
        await repeat(page, 'form-input', 100, async (i) => {
          const value = `LAB draft ${i}`;
          await name.fill(value);
          if (await name.inputValue() !== value) throw new Error('Input lost the draft');
          await page.evaluate(() => new Promise(requestAnimationFrame));
          return { value };
        });
        await screenshot(page, 'form');
      }
      if (opened !== null) {
        await run(page, 'back-to-catalog', 0, 'probe', async () => {
          await page.goBack();
          await page.locator('.catalog-table tbody tr').first().waitFor();
          return { filterBefore, filterAfter: await filter.inputValue(), ...await readPage(page) };
        });
      }
    } else {
      if (scenario === 'motion' || scenario === 'cpu') emit({ action: 'memory', phase: 'blank', processes: await browserMemory() });
      const boot = await run(page, 'initial-scene', 0, 'setup', async () => {
        const initialNavigation = async () => {
          await page.goto(map, { waitUntil: 'domcontentloaded', timeout });
          return ready(page);
        };
        const readyFromNavigationMs = scenario === 'cpu'
          ? await diagnose(page, 'map-open', initialNavigation)
          : await initialNavigation();
        if (scenario === 'client-paths') await page.waitForLoadState('networkidle');
        const result = await readPage(page);
        result.readyFromNavigationMs = readyFromNavigationMs;
        result.onscreenAnchors = await page.evaluate(() => Array.from(document.querySelectorAll('span[data-connection-point-id]')).filter((anchor) => {
          const box = anchor.getBoundingClientRect();
          return box.width > 0 && box.height > 0 && box.left < innerWidth && box.right > 0 && box.top < innerHeight && box.bottom > 0;
        }).length);
        result.capabilities = await page.evaluate(() => ({
          webgl: Boolean(document.createElement('canvas').getContext('webgl')),
          webgpuApi: Boolean(navigator.gpu),
        }));
        return result;
      });
      if (boot === null) throw new Error('Scene failed setup');
      if (scenario === 'motion' || scenario === 'cpu') emit({ action: 'memory', phase: 'loaded', processes: await browserMemory() });
      await screenshot(page, scenario);
      if (scenario === 'presence') {
        const saved = await page.request.post('/api/v1/maps', { data: { name: 'LAB-02C empty map' } });
        if (!saved.ok()) throw new Error(`Create empty map: HTTP ${saved.status()}`);
        const { map_ref: { entity_id: mapId } } = await saved.json();
        const target = `/map?map=${mapId}&view=physical`;
        try {
          for (const phase of ['nonempty', 'empty-response', 'error-response']) {
            await run(page, 'first-run', 0, phase, async () => {
              const routePattern = '**/api/v1/catalog/equipment-exists';
              if (phase !== 'nonempty') {
                await page.route(routePattern, route => route.fulfill(phase === 'empty-response'
                  ? { json: false } : { status: 503, json: { detail: 'Lab probe' } }));
              }
              try {
                const [response] = await Promise.all([
                  page.waitForResponse(item => item.url().endsWith('/equipment-exists')),
                  page.goto(target, { waitUntil: 'domcontentloaded' }),
                ]);
                const value = await response.json();
                if (phase === 'nonempty' && value !== true) throw new Error('Expected seeded equipment');
                const cta = page.getByRole('link', { name: 'Создать первое оборудование' });
                if (phase === 'empty-response') await cta.waitFor();
                await page.waitForLoadState('networkidle');
                const shown = await cta.isVisible();
                if (shown !== (phase === 'empty-response')) throw new Error('Unexpected first-run CTA');
                await screenshot(page, phase);
                return { status: response.status(), value, shown, ...await readPage(page) };
              } finally {
                await page.unroute(routePattern);
              }
            });
          }
        } finally {
          const removed = await page.request.delete(`/api/v1/maps/${mapId}`);
          if (!removed.ok()) throw new Error(`Remove empty map: HTTP ${removed.status()}`);
        }
      } else if (scenario === 'client-paths') {
        const trace = page.getByRole('button', { name: 'Трассировка', exact: true });
        for (const phase of ['first', 'reopen']) {
          await run(page, 'trace-picker', 0, phase, async () => {
            await trace.click();
            const source = page.getByLabel('Откуда', { exact: true });
            await source.locator('option').nth(1).waitFor({ state: 'attached' });
            const options = await source.locator('option').evaluateAll(items => items.slice(1).map(item => item.value));
            const outside = options.find(id => !fixture.focus_objects.includes(id));
            if (scope === 'FOCUS' && !outside) throw new Error('No equipment outside the map');
            if (outside) await source.selectOption(outside);
            await page.waitForLoadState('networkidle');
            const observed = { equipment: options.length, selected: await source.inputValue(), ...await readPage(page) };
            await screenshot(page, `trace-${phase}`);
            await page.getByRole('button', { name: 'Свернуть', exact: true }).click();
            return observed;
          });
        }
        for (const [label, mode] of [['Логическая', 'logical'], ['Физическая', 'physical']]) {
          await run(page, 'switch-view', 0, mode, async () => {
            const layer = mode === 'logical' ? 'L2' : 'L1';
            const [projection] = await Promise.all([
              page.waitForResponse(response => response.url().endsWith('/projection') &&
                response.request().postDataJSON().layer === layer &&
                response.request().postDataJSON().scope?.include_entities?.length === fixture.memberships[scope]),
              page.getByRole('button', { name: label, exact: true }).click(),
            ]);
            if (!projection.ok()) throw new Error(`Projection HTTP ${projection.status()}`);
            await projection.finished();
            await page.waitForURL(new RegExp(`view=${mode}`));
            if (mode === 'physical') await ready(page);
            await page.waitForLoadState('networkidle');
            return readPage(page);
          });
        }
        if (scope === 'FOCUS' && fixture.profile === 'SMALL') {
          await run(page, 'switch-map', 0, 'physical', async () => {
            await page.locator('.map-toolbar-dropdown button').first().click();
            await page.getByRole('option', { name: /OVERVIEW/ }).click();
            await page.waitForURL(url => url.searchParams.get('map') === fixture.maps.OVERVIEW);
            await page.waitForFunction(count =>
              document.querySelectorAll('.react-flow__node:has([data-connection-point-id])').length === count,
              fixture.memberships.OVERVIEW);
            return readPage(page);
          });
        }
      } else if (scenario === 'input') {
        const exactPort = page.locator(portSelector(fixture.focus_points[0]));
        await repeat(page, 'exact-pointer-target', 100, async () => {
          const box = await exactPort.boundingBox();
          if (!box) throw new Error('Canonical port is not visible');
          const x = box.x + box.width / 2;
          const y = box.y + box.height / 2;
          await page.evaluate(() => {
            window.labHit = null;
            document.addEventListener('pointerdown', (event) => {
              const target = event.target.closest('span[data-connection-point-id]');
              const input = performance.now();
              requestAnimationFrame(() => { window.labHit = { id: target?.dataset.connectionPointId, inputToFrameMs: performance.now() - input }; });
            }, { once: true, capture: true });
          });
          await page.mouse.click(x, y);
          await page.waitForFunction(() => window.labHit !== null);
          const hit = await page.evaluate(() => window.labHit);
          if (hit.id !== fixture.focus_points[0]) throw new Error(`Wrong pointer target: ${JSON.stringify(hit)}`);
          return hit;
        });
        await run(page, 'choose-cable-from-shared-route', 0, 'probe', async () => {
          const segment = page.locator('.cable-route-hit[data-cable-count]:not([data-cable-count="1"])').first();
          await segment.press('Enter');
          const choice = page.locator('.cable-route-popup[role="dialog"] button').first();
          await choice.waitFor({ timeout: 5000 });
          const label = await choice.locator('strong').innerText();
          await choice.click();
          await page.locator('.cable-route-popup[role="dialog"]').waitFor({ state: 'detached' });
          const confirmation = page.getByText(label, { exact: true }).filter({ visible: true }).first();
          await confirmation.waitFor({ timeout: 5000 });
          return { label, ...await readPage(page) };
        });
        await run(page, 'exact-port-context', 0, 'probe', async () => {
          await exactPort.click({ button: 'right' });
          const menu = page.locator('.map-context-menu');
          await menu.getByRole('menuitem').first().waitFor();
          const detailPath = `/api/v1/topology/physical-objects/${fixture.focus_objects[0]}`;
          if (!records.api.some((record) => record.path === detailPath && record.status === 200)) {
            throw new Error('No successful detail read for the selected canonical object');
          }
          return { label: await menu.innerText(), ...await readPage(page) };
        });
      } else if (scenario === 'controls' || scenario === 'hide') {
        const section = page.getByRole('button', { name: /Компоновка ·/ });
        await section.click();
        if (scenario === 'controls') {
          const face = page.locator('.map-utility-panel select').filter({ has: page.locator('option[value="REAR"]') }).first();
          await repeat(page, 'face', 50, async (i) => {
            const rear = i % 2 === 0;
            const anchor = page.locator(portSelector(fixture.focus_points[rear ? 1 : 0]));
            await face.selectOption(rear ? 'REAR' : 'FRONT');
            await anchor.waitFor();
            return { face: rear ? 'REAR' : 'FRONT', anchor: fixture.focus_points[rear ? 1 : 0] };
          });
          await face.selectOption('FRONT');
          await page.locator(portSelector(fixture.focus_points[0])).waitFor();
          const frame = page.locator(`[data-location-id="${fixture.rack_ids[0]}"]`);
          await repeat(page, 'collapse-expand', 50, async (i) => {
            const expanded = i % 2 !== 0;
            const target = page.locator(portSelector(fixture.focus_points[0]));
            await frame.locator('.location-action').first().click();
            await target.waitFor({ state: expanded ? 'visible' : 'detached' });
            return { expanded, anchor: fixture.focus_points[0] };
          });
        }
        const hideEmpty = page.locator('.map-utility-panel input[type="checkbox"]').nth(1);
        await repeat(page, 'hide-empty', 50, async () => {
          const requested = !(await hideEmpty.isChecked());
          const [response] = await Promise.all([
            page.waitForResponse((item) => item.url().endsWith('/automatic-layout') && item.request().method() === 'PUT'),
            hideEmpty.click(),
          ]);
          if (!response.ok()) throw new Error('Automatic layout update failed');
          await page.waitForFunction((wanted) =>
            document.querySelectorAll('.map-utility-panel input[type="checkbox"]')[1]?.checked === wanted, requested);
          await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
          return { hideEmpty: requested, locationFrames: await page.locator('.location-frame').count() };
        });
      } else if (scenario === 'motion') {
        const pane = await page.locator('.react-flow__pane').boundingBox();
        if (!pane) throw new Error('Missing pan surface');
        for (let i = 0; i < 3; i++) {
          await run(page, 'pan-zoom-30s', i, 'measured', async () => {
            await page.evaluate(() => {
              window.labFrames = [];
              window.labLongTasks = [];
              window.labMotionStart = performance.now();
              window.labMotionLayoutStart = performance.getEntriesByName('netmap:layout-duration').length;
              window.labCameraChanges = 0;
              const viewport = document.querySelector('.react-flow__viewport');
              window.labMotionObserver = new MutationObserver(() => window.labCameraChanges++);
              window.labMotionObserver.observe(viewport, { attributes: true, attributeFilter: ['style'] });
              const sample = (now) => {
                window.labFrames.push(now);
                if (now - window.labMotionStart < 30000) requestAnimationFrame(sample);
              };
              requestAnimationFrame(sample);
            });
            const start = performance.now();
            const x = pane.x + 45;
            const y = pane.y + pane.height * .36;
            while (performance.now() - start < 30000) {
              await page.mouse.move(x, y);
              await page.mouse.down();
              await page.mouse.move(x + 35, y + 20, { steps: 8 });
              await page.mouse.move(x, y, { steps: 8 });
              await page.mouse.up();
              await page.mouse.wheel(0, 35);
              await page.mouse.wheel(0, -35);
            }
            const evidence = await page.evaluate(() => {
              window.labMotionObserver.disconnect();
              const pane = document.querySelector('.react-flow__pane').getBoundingClientRect();
              const intersects = element => {
                const rect = element.getBoundingClientRect();
                return rect.right >= pane.left && rect.left <= pane.right &&
                  rect.bottom >= pane.top && rect.top <= pane.bottom;
              };
              const count = selector => Array.from(document.querySelectorAll(selector)).filter(intersects).length;
              return { frames: window.labFrames, cameraChanges: window.labCameraChanges,
                layoutRecalculations: performance.getEntriesByName('netmap:layout-duration').length - window.labMotionLayoutStart,
                viewportIntersection: { nodes: count('.react-flow__node:has([data-connection-point-id])'),
                  anchors: count('span[data-connection-point-id]'), routes: count('path[data-route-segment]') } };
            });
            if (!evidence.cameraChanges) throw new Error('Pan and zoom did not change the camera');
            return { ...evidence, ...await readPage(page) };
          });
        }
      } else if (scenario !== 'cpu') {
        const first = page.locator(mapNodes).first();
        await run(page, 'select-physical-node', 0, 'probe', async () => {
          await first.click({ position: { x: 10, y: 10 } });
          await page.waitForFunction(() => document.querySelector('.react-flow__node.selected'));
          return readPage(page);
        });
      }
    }
  }
} finally {
  await browser?.close();
}
