import { chromium, expect } from '@playwright/test';
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const directory = process.argv[2];
const fixture = JSON.parse(readFileSync(join(directory, 'control-fixture.json'), 'utf8'));
const baseURL = 'http://127.0.0.1:15101';
const browser = await chromium.launch({ headless: false });
const output = join(directory, 'control-browser.jsonl');
const emit = row => appendFileSync(output, JSON.stringify(row) + '\n');
const clientControl = process.env.LAB_CLIENT_CONTROL === '1';

try {
  const context = await browser.newContext({ baseURL, viewport: { width: 1920, height: 1080 }, locale: 'ru-RU' });
  const page = await context.newPage();
  await page.addInitScript(() => { window.__NETMAP_PERF__ = true; });
  page.setDefaultTimeout(10000);
  emit({ fixture_rows_sha256: fixture.fixture_rows_sha256, chromium: browser.version(), profile: 'DEV',
    viewport: { width: 1920, height: 1080 }, trialsPerMap: 3, timeoutMs: 10000 });
  for (const [label, map] of Object.entries(fixture.maps)) {
    for (let trial = 0; trial < 3; trial++) {
      try {
        await page.goto(`/map?map=${map.id}&variant=${map.variant}&view=physical`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(count =>
          document.querySelectorAll('[data-testid="blueprint-map-node"]').length === count &&
          performance.getEntriesByName('netmap:time-to-map').length > 0, map.members.length);
        const structuralObservedMs = await page.evaluate(() => performance.now());
        const offMap = page.locator('.off-map-continuation');
        await expect(offMap).toHaveCount(1);
        await expect(offMap).toHaveAttribute('aria-label', new RegExp(label === 'AB' ? 'CTRL panel 02' : 'CTRL panel 03'));
        const dense = page.getByTestId('blueprint-map-node').filter({ hasText: map.labels[0] });
        await expect(dense.locator('span[data-connection-point-id]')).toHaveCount(49);
        const marker = dense.locator(`span[data-connection-point-id="${fixture.optic_point}"].blueprint-map-node__port--transceiver`);
        await expect(marker).toBeVisible();
        await expect(dense.locator(`[data-installation-id="${fixture.board_installation}"]`)).toBeVisible();
        const geometry = await page.evaluate(ids => {
          const box = el => {
            const { x, y, width, height } = el.getBoundingClientRect();
            return { x, y, width, height };
          };
          const paths = selector => [...document.querySelectorAll(selector)].map(e => ({
            path: e.getAttribute('d'), cables: e.getAttribute('data-cable-ids'),
          }));
          return {
            dpr: devicePixelRatio,
            camera: document.querySelector('.react-flow__viewport')?.style.transform,
            layout: performance.getEntriesByName('netmap:layout-duration').map(e => e.toJSON()),
            objects: [...document.querySelectorAll('[data-testid="blueprint-map-node"]')].map(box),
            racks: ids.map(id => box(document.querySelector(`.location-frame[data-location-id="${id}"]`))),
            routePaths: paths('path[data-route-segment]'),
            offMapPaths: paths('.off-map-continuation path'),
            modules: [...document.querySelectorAll('[data-installation-id]')].map(e => ({ id: e.dataset.installationId, box: box(e) })),
          };
        }, map.racks);
        if (trial === 0) await page.screenshot({ path: join(directory, `control-${label}.png`) });

        await page.getByRole('button', { name: /Инструменты/ }).click();
        await page.locator('.map-utility-panel__content button').filter({ hasText: /Соединить/ }).click();
        await page.evaluate(id => {
          const anchor = document.querySelector(`span[data-connection-point-id="${id}"]`);
          window.controlSelection = {};
          document.addEventListener('pointerdown', event => {
            const t0 = performance.now();
            window.controlSelection = { t0, domHit: event.target.closest('span[data-connection-point-id]')?.dataset.connectionPointId };
            const observer = new MutationObserver(() => {
              if (!anchor.classList.contains('blueprint-map-node__port--wiring-source')) return;
              window.controlSelection.selectedSource = anchor.dataset.connectionPointId;
              window.controlSelection.selectedObservedMs = performance.now();
              observer.disconnect();
            });
            observer.observe(anchor, { attributes: true, attributeFilter: ['class'] });
            requestAnimationFrame(now => { window.controlSelection.rafMs = now; });
          }, { capture: true, once: true });
        }, fixture.optic_point);
        await marker.click();
        await expect(marker).toHaveClass(/wiring-source/);
        await expect(page.locator('.map-wiring-panel')).toContainText(/CTRL panel 00/);
        await page.waitForFunction(() => window.controlSelection.rafMs !== undefined);
        const selection = await page.evaluate(() => window.controlSelection);
        expect(selection.domHit).toBe(fixture.optic_point);
        expect(selection.selectedSource).toBe(fixture.optic_point);
        emit({ label, trial, ok: true, structuralObservedMs, geometry, selection,
          wiringPanel: await page.locator('.map-wiring-panel').innerText() });
        if (clientControl && label === 'AB' && trial === 0) {
          const panel = page.locator('.map-wiring-panel');
          await panel.getByRole('button', { name: 'Отмена' }).click();
          const connect = page.locator('.map-utility-panel__content button').filter({ hasText: /Соединить/ });
          for (let index = 0; index < 105; index++) {
            try {
              await connect.click();
              await page.evaluate(id => {
                document.addEventListener('pointerdown', event => {
                  const start = performance.now();
                  const hit = event.target.closest('span[data-connection-point-id]')?.dataset.connectionPointId;
                  const anchor = document.querySelector(`span[data-connection-point-id="${id}"]`);
                  const observer = new MutationObserver(() => {
                    if (!anchor.classList.contains('blueprint-map-node__port--wiring-source')) return;
                    window.labAppliedSelection = { hit, selected: anchor.dataset.connectionPointId, ms: performance.now() - start };
                    observer.disconnect();
                  });
                  observer.observe(anchor, { attributes: true, attributeFilter: ['class'] });
                }, { once: true, capture: true });
                window.labAppliedSelection = null;
              }, fixture.optic_point);
              await marker.click();
              await expect(panel).toContainText('CTRL panel 00');
              await page.waitForFunction(() => window.labAppliedSelection !== null);
              const applied = await page.evaluate(() => window.labAppliedSelection);
              expect(applied.selected).toBe(fixture.optic_point);
              emit({ action: 'applied-exact-selection', index, phase: index < 5 ? 'warmup' : 'measured', ok: true, ...applied });
              await panel.getByRole('button', { name: 'Отмена' }).click();
            } catch (error) {
              emit({ action: 'applied-exact-selection', index, ok: false, error: String(error) });
              break;
            }
          }
        }
      } catch (error) {
        emit({ label, trial, ok: false, error: String(error) });
        throw error;
      }
    }
  }
  if (clientControl) {
    const ab = fixture.maps.AB;
    await page.goto(`/map?map=${ab.id}&variant=${ab.variant}&view=physical`, { waitUntil: 'domcontentloaded' });
    const nodes = page.getByTestId('blueprint-map-node');
    await expect(nodes).toHaveCount(ab.members.length);
    try {
      await page.getByRole('button', { name: 'Логическая', exact: true }).click();
      await page.waitForURL(url => url.searchParams.get('view') === 'logical');
      const start = await page.evaluate(() => performance.now());
      await page.getByRole('button', { name: 'Трассировка', exact: true }).click();
      await page.getByLabel('Режим трассировки').selectOption('member');
      await page.getByLabel('Откуда', { exact: true }).selectOption(ab.members[0]);
      await page.getByLabel('Куда', { exact: true }).selectOption(fixture.maps.ABC.members[2]);
      const from = { point_id: fixture.route[0].from, member_index: 1 };
      const to = { point_id: fixture.route[3].to, member_index: 1 };
      await page.getByLabel('Канал источника').selectOption(`${from.point_id}:1`);
      await page.getByLabel('Канал назначения').selectOption(`${to.point_id}:1`);
      const [response] = await Promise.all([
        page.waitForResponse(item => item.url().endsWith('/v1/traces/l1')),
        page.getByRole('button', { name: 'Трассировать', exact: true }).click(),
      ]);
      expect(response.ok()).toBe(true);
      expect(response.request().postDataJSON()).toEqual({ from, to });
      const result = await response.json();
      expect(result.verdict).toBe('REACHABLE');
      expect(result.edges).toHaveLength(4);
      for (const [index, edge] of result.edges.entries()) {
        expect(edge.evidence_refs).toEqual(expect.arrayContaining([
          expect.objectContaining({ entity_type: 'ConnectionMember', entity_id: fixture.route[index].member }),
        ]));
      }
      await page.waitForURL(url => url.searchParams.get('view') === 'physical');
      await expect(page.getByRole('region', { name: 'Результат трассировки L1' })).toContainText('Физический L1-путь доказан');
      const ms = await page.evaluate(t0 => performance.now() - t0, start);
      await page.screenshot({ path: join(directory, 'control-trace.png') });
      emit({ action: 'trace-off-map', ok: true, ms, from, to,
        verdict: result.verdict, evidence: result.edges.map(edge => edge.evidence_refs) });
      await page.getByRole('button', { name: 'Свернуть', exact: true }).click();
    } catch (error) {
      emit({ action: 'trace-off-map', ok: false, error: String(error) });
      if (await page.getByRole('button', { name: 'Свернуть', exact: true }).isVisible()) {
        await page.getByRole('button', { name: 'Свернуть', exact: true }).click();
      }
    }
    for (const [label, expected] of [['ABC', 3], ['ABCD', 4]]) {
      try {
        const name = fixture.maps[label].labels.at(-1);
        const pane = page.locator('.react-flow__pane');
        await pane.click({ button: 'right', position: { x: 24, y: 120 } });
        await page.getByRole('menuitem', { name: /Добавить на карту/ }).click();
        await page.getByLabel('Поиск оборудования').fill(name);
        const selection = page.getByRole('button', { name, exact: true });
        await selection.waitFor();
        const start = await page.evaluate(() => performance.now());
        await selection.click();
        await expect(nodes).toHaveCount(expected);
        await expect(nodes.filter({ hasText: name })).toHaveCount(1);
        await expect(page.locator('.off-map-continuation')).toHaveCount(1);
        const result = await page.evaluate(startTime => ({
          ms: performance.now() - startTime,
          layout: performance.getEntriesByName('netmap:layout-duration').filter(e => e.startTime >= startTime).map(e => e.toJSON()),
          paths: Array.from(document.querySelectorAll('path[data-route-segment]'), path => path.getAttribute('data-cable-ids')),
          continuations: Array.from(document.querySelectorAll('.off-map-continuation'), element => element.getAttribute('aria-label')),
        }), start);
        expect(new URL(page.url()).searchParams.get('map')).toBe(ab.id);
        emit({ action: 'membership-mutation', label, expected, ok: true, ...result });
      } catch (error) {
        emit({ action: 'membership-mutation', label, expected, ok: false, error: String(error) });
        break;
      }
    }
  }
} finally {
  await browser.close();
}
