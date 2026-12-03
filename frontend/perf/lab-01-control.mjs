import { chromium, expect } from '@playwright/test';
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const directory = process.argv[2];
const fixture = JSON.parse(readFileSync(join(directory, 'control-fixture.json'), 'utf8'));
const baseURL = 'http://127.0.0.1:15101';
const browser = await chromium.launch({ headless: false });
const output = join(directory, 'control-browser.jsonl');
const emit = row => appendFileSync(output, JSON.stringify(row) + '\n');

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
      } catch (error) {
        emit({ label, trial, ok: false, error: String(error) });
        throw error;
      }
    }
  }
} finally {
  await browser.close();
}
