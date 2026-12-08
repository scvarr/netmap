import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';

const originRoute = '/catalogs/port-types';
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

test.beforeEach(async ({ page, baseURL }, info) => {
  const login = process.env.NETMAP_R0201_TEST_LOGIN;
  const password = process.env.NETMAP_R0201_TEST_PASSWORD;
  test.skip(!login || !password, 'Supply a signed-in-capable account on the isolated R02-01 browser project.');
  if (info.project.name === 'desktop') await page.setViewportSize({ width: 1440, height: 1000 });
  const result = await page.request.post('/api/auth/login', {
    headers: { origin: baseURL!, 'X-NetMap-CSRF': '1' }, data: { login, password },
  });
  expect(result.ok()).toBe(true);
  expect((await result.json()).state).toBe('authenticated');
  await page.goto('/start');
});

test.afterEach(async ({ page, baseURL }, info) => {
  if (info.status === 'skipped') return;
  const identity = await (await page.request.get('/api/auth/protected', { headers: { origin: baseURL! } })).json();
  const headers = { origin: baseURL!, 'X-NetMap-CSRF': '1', 'X-NetMap-Settings-Context': identity.settings_context };
  const { revision } = await (await page.request.get('/api/auth/settings', { headers })).json();
  const reset = await page.request.post('/api/auth/settings', {
    headers, data: { operation: 'reset_category', category: 'appearance', revision },
  });
  expect(reset.ok()).toBe(true);
});

for (const locale of ['ru', 'en'] as const) {
  const ru = locale === 'ru';
  const theme = ru ? 'light' : 'dark';

  test('REV-04–06 · ' + locale + ' / ' + theme, async ({ page }, info) => {
    await page.getByRole('button', { name: /^(Settings|Настройки)$/ }).click();
    await page.locator('[id="setting-ui.theme"]').selectOption(theme);
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await page.locator('[id="setting-ui.locale"]').selectOption(locale);
    await expect(page.locator('html')).toHaveAttribute('lang', locale);

    const libraryTitle = ru ? 'Типы окончаний' : 'Termination types';
    const menus = [
      { id: 'catalog-actions', label: ru ? 'Справочники' : 'Catalogs' },
      { id: 'administration-actions', label: ru ? 'Администрирование' : 'Administration' },
      { id: 'window-actions', label: ru ? 'Окна' : 'Windows' },
      { id: 'user-actions', label: '', alignEnd: true },
    ];
    for (const { id, label, alignEnd } of menus) {
      const trigger = page.locator(`[aria-controls="${id}"]`);
      const menu = page.locator('#' + id);
      if (label) await expect(trigger).toHaveAccessibleName(label);
      await trigger.press('Enter');
      await expect(menu.getByRole('button').first()).toBeFocused();
      const bounds = await menu.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        const anchor = element.previousElementSibling!.getBoundingClientRect();
        return {
          x: rect.x, right: rect.right, width: rect.width, anchor: anchor.x, anchorRight: anchor.right,
          viewport: document.documentElement.clientWidth, bottom: rect.bottom, top: rect.top, height: innerHeight,
          margin: Number.parseFloat(getComputedStyle(element).getPropertyValue('--space')),
        };
      });
      const preferred = alignEnd ? bounds.anchorRight - bounds.width : bounds.anchor;
      const expected = Math.max(bounds.margin, Math.min(preferred, bounds.viewport - bounds.margin - bounds.width));
      expect(Math.abs(bounds.x - expected)).toBeLessThan(1);
      expect(bounds.top).toBeGreaterThanOrEqual(0);
      expect(bounds.bottom).toBeLessThanOrEqual(bounds.height);
      if (id === 'window-actions' && info.project.name === 'mobile') {
        await page.screenshot({ path: info.outputPath('windows-menu.png') });
      }
      await page.keyboard.press('Escape');
      await expect(menu).toBeHidden();
      await expect(trigger).toBeFocused();
    }

    await button(page, ru ? 'Справочники' : 'Catalogs').click();
    await button(page, libraryTitle).click();
    await expect(page).toHaveURL(originRoute);
    const windows = button(page, ru ? 'Окна' : 'Windows');
    await windows.click();
    const windowMenu = page.locator('#window-actions');
    const activate = windowMenu.getByRole('button', { name: libraryTitle, exact: true });
    const close = windowMenu.getByRole('button', { name: ru ? 'Закрыть типы окончаний' : 'Close termination types' });
    await expect(activate).toBeVisible();
    await expect(close).toBeVisible();
    await windowMenu.getByRole('button', { name: ru ? 'Настройки' : 'Settings', exact: true }).press('Enter');
    await expect(page).toHaveURL('/settings');
    await windows.click();
    await activate.press('Enter');
    await expect(page).toHaveURL(originRoute);
    await windows.click();
    await close.press('Enter');
    await expect(page.getByRole('tab', { name: libraryTitle, exact: true })).toHaveCount(0);
    await button(page, ru ? 'Справочники' : 'Catalogs').click();
    await button(page, libraryTitle).click();

    const labels = ru ? 'Обозначения каналов' : 'Channel labels';
    await expect(page.getByRole('columnheader', { name: labels })).toBeVisible();
    await expect(page.getByRole('columnheader', { name: ru ? 'Количество каналов' : 'Channel count' })).toBeVisible();
    const create = button(page, ru ? 'Создать' : 'Create');
    await expect(create).toBeEnabled();
    await create.press('Enter');
    const dialog = page.getByRole('dialog');
    const hex = dialog.getByLabel(ru ? 'Цвет HEX' : 'HEX color');
    const sample = dialog.getByLabel(ru ? 'Произвольный цвет' : 'Custom color');
    const palette = dialog.getByRole('group', { name: ru ? 'Палитра' : 'Palette', exact: true });
    const preset = palette.getByRole('button', { name: '#007A78', exact: true });
    await expect(dialog.getByLabel(labels)).toHaveAccessibleDescription(
      ru ? /минимальная отдельно адресуемая.*в порядке каналов/ : /smallest independently addressable.*in channel order/,
    );
    await dialog.locator('input[name=name]').fill('Color trial');
    await preset.press('Space');
    await expect(preset).toHaveAttribute('aria-pressed', 'true');
    await expect(preset).toHaveCSS('background-color', 'rgb(0, 122, 120)');
    await expect(hex).toHaveValue('#007A78');
    await expect(sample).toHaveValue('#007a78');
    await sample.fill('#123abc');
    await expect(hex).toHaveValue('#123ABC');
    await hex.fill('#def012');
    await expect(sample).toHaveValue('#def012');
    await hex.fill('#12');
    await expect(hex).toHaveAttribute('aria-invalid', 'true');
    await dialog.getByRole('button', { name: ru ? 'Продолжить' : 'Continue', exact: true }).click();
    await expect(hex).toBeFocused();
    await expect(dialog.getByRole('button', { name: ru ? 'Подтвердить' : 'Confirm', exact: true })).toHaveCount(0);
    await hex.fill('#345678');
    if (info.project.name === 'desktop') await dialog.screenshot({ path: info.outputPath('color-picker.png') });

    let posts = 0;
    page.on('request', (request) => {
      if (request.method() === 'POST' && request.url().endsWith('/api/auth/library/operations')) posts++;
    });
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(create).toBeFocused();
    expect(posts).toBe(0);
    await create.click();
    await expect(hex).toHaveValue('#426E99');
    const name = 'Corrective color ' + randomUUID();
    await dialog.locator('input[name=name]').fill(name);
    await hex.fill('#12ab34');
    await dialog.getByRole('button', { name: ru ? 'Продолжить' : 'Continue', exact: true }).click();
    await dialog.getByRole('button', { name: ru ? 'Подтвердить' : 'Confirm', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await page.getByRole('searchbox').fill(name);
    await button(page, (ru ? 'Свойства типа окончания' : 'Termination type properties') + ' · ' + name).click();
    await expect(dialog).toContainText('#12AB34');
    expect(posts).toBe(1);
  });
}
