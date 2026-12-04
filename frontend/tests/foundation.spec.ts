import { expect, test } from '@playwright/test';

test('same-origin readiness, language switch and retry', async ({ page }, testInfo) => {
  const ready = page.waitForResponse((response) =>
    new URL(response.url()).pathname === '/api/health' && response.status() === 200,
  );
  await page.goto('/');
  expect(await (await ready).json()).toEqual({ status: 'ok' });
  await expect(page.getByRole('status')).toHaveText('Сервер и база данных готовы');
  await expect(page.locator('html')).toHaveAttribute('lang', 'ru');

  const language = page.getByRole('combobox', { name: 'Язык' });
  await page.keyboard.press('Tab');
  await expect(language).toBeFocused();
  await language.selectOption('en');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByRole('status')).toHaveText('Server and database are ready');

  const statusUrl = '**/api/health';
  await page.route(statusUrl, (route) =>
    route.fulfill({ status: 503, json: { status: 'unavailable' } }),
  );
  const retry = page.getByRole('button', { name: 'Check again' });
  await retry.click();
  await expect(page.getByRole('status')).toHaveText('Server or database is unavailable');
  await page.unroute(statusUrl);
  await retry.click();
  await expect(page.getByRole('status')).toHaveText('Server and database are ready');
  expect(await page.locator('body').evaluate((body) => body.scrollWidth))
    .toBeLessThanOrEqual(page.viewportSize()!.width);
  await page.screenshot({ path: testInfo.outputPath('foundation.png') });
});
