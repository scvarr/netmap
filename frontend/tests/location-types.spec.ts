import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';

const locations = '/catalogs/location-types';
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function libraryHeaders(page: Page, origin: string) {
  const identity = await (await page.request.get('/api/auth/protected', { headers: { origin } })).json();
  return { origin, 'X-NetMap-CSRF': '1', 'X-NetMap-Settings-Context': identity.settings_context as string };
}

test.beforeEach(async ({ page, baseURL }) => {
  const login = process.env.NETMAP_R0201_TEST_LOGIN;
  const password = process.env.NETMAP_R0201_TEST_PASSWORD;
  test.skip(!login || !password, 'Supply a library administrator on the isolated browser project.');
  const response = await page.request.post('/api/auth/login', {
    headers: { origin: baseURL!, 'X-NetMap-CSRF': '1' }, data: { login, password },
  });
  expect((await response.json()).state).toBe('authenticated');
  const headers = await libraryHeaders(page, baseURL!);
  const { revision } = await (await page.request.get('/api/auth/settings', { headers })).json();
  expect((await page.request.post('/api/auth/settings', {
    headers, data: { operation: 'reset_category', category: 'appearance', revision },
  })).ok()).toBe(true);
  await page.goto('/start');
});

for (const locale of ['ru', 'en'] as const) {
  test(`corrective catalog navigation (${locale})`, async ({ page, baseURL }, info) => {
    const ru = locale === 'ru';
    const headers = await libraryHeaders(page, baseURL!);
    const settings = '/api/auth/settings';
    let { revision } = await (await page.request.get(settings, { headers })).json();
    try {
      const changed = await page.request.post(settings, { headers,
        data: { operation: 'set', id: 'ui.locale', value: locale, revision } });
      expect(changed.ok()).toBe(true);
      ({ revision } = await changed.json());
      await page.goto('/catalogs/cable-types');
      await button(page, ru ? 'Справочники' : 'Catalogs').press('Enter');
      await expect(button(page, ru ? 'Типы кабелей' : 'Cable types')).toHaveCount(0);
      await button(page, ru ? 'Типы местоположений' : 'Location types').press('Enter');
      await expect(page).toHaveURL(locations);
      const search = page.getByRole('searchbox', { name: ru ? 'Поиск по названию' : 'Search by name' });
      await search.fill('Территория');
      const location = button(page, (ru ? 'Свойства типа местоположения' : 'Location type properties') + ' · Территория');
      await expect(location).toBeVisible();
      await location.press('Enter');
      const dialog = page.getByRole('dialog');
      await expect(dialog.getByLabel('UUID')).toHaveValue(/^[0-9a-f-]{36}$/);
      await expect(dialog.getByRole('searchbox')).toHaveCount(0);
      await page.screenshot({ path: info.outputPath('location-properties.png') });
      await page.keyboard.press('Escape');
      await expect(location).toBeFocused();
    } finally {
      expect((await page.request.post(settings, { headers,
        data: { operation: 'reset_category', category: 'appearance', revision } })).ok()).toBe(true);
    }
  });
}
for (const locale of ['ru', 'en'] as const) {
  for (const theme of ['light', 'dark'] as const) {
    test(`Corrective 01 · separated delete and keyboard cancellation (${locale}, ${theme})`, async ({
      page, baseURL,
    }, info) => {
      const headers = await libraryHeaders(page, baseURL!);
      const settings = '/api/auth/settings';
      let { revision } = await (await page.request.get(settings, { headers })).json();
      for (const [id, value] of [['ui.theme', theme], ['ui.locale', locale]]) {
        const response = await page.request.post(settings, { headers, data: { operation: 'set', id, value, revision } });
        expect(response.ok()).toBe(true);
        ({ revision } = await response.json());
      }

      const catalog = locations;
      const catalogName = 'Территория';
      const endpoint = '/api/auth/library/' + catalog.split('/').at(-1);
      const ru = locale === 'ru';
      const propertiesTitle = ru ? 'Свойства типа местоположения' : 'Location type properties';
      const deleteLabel = ru ? 'Удалить' : 'Delete';
      const properties = page.getByRole('dialog', { name: propertiesTitle, exact: true });
      const confirmation = page.getByRole('dialog', { name: deleteLabel, exact: true });
      const remove = properties.getByRole('button', { name: deleteLabel, exact: true });
      const close = properties.getByRole('button', { name: ru ? 'Закрыть свойства' : 'Close properties', exact: true });
      const target = button(page, propertiesTitle + ' · ' + catalogName);
      const mutations: string[] = [];
      page.on('request', (request) => {
        if (request.method() === 'POST' && request.url().endsWith(endpoint + '/operations')) mutations.push(request.url());
      });

      try {
        await page.goto(catalog);
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        await expect(page.locator('html')).toHaveAttribute('lang', locale);
        await expect(target).toBeEnabled();
        await target.press('Enter');
        await expect(close).toBeFocused();
        const id = await properties.getByLabel('UUID').inputValue();
        const record = endpoint + '/' + id;
        const before = await (await page.request.get(record, { headers })).json();
        const primary = properties.locator('.workspace-actions');
        await expect(primary.getByRole('button')).toHaveText(ru ? ['Закрыть свойства', 'Изменить', 'Архивировать']
          : ['Close properties', 'Edit', 'Archive']);
        const separated = properties.locator('.port-properties-delete');
        await expect(separated).toHaveCSS('border-top-style', 'solid');
        await expect(separated).toHaveCSS('border-top-width', '1px');
        await expect(remove.locator('svg')).toHaveAttribute('aria-hidden', 'true');
        const styles = await remove.evaluate((element) => {
          const buttonStyle = getComputedStyle(element);
          const dialogStyle = getComputedStyle(element.closest('dialog')!);
          const icon = element.querySelector('svg')!;
          return {
            text: buttonStyle.color, border: buttonStyle.borderTopColor, stroke: getComputedStyle(icon).stroke,
            surface: dialogStyle.backgroundColor, background: buttonStyle.backgroundColor,
          };
        });
        expect(styles).toMatchObject({
          text: theme === 'light' ? 'rgb(141, 41, 41)' : 'rgb(255, 192, 186)',
          border: styles.text, stroke: styles.text, background: styles.surface,
        });
        const actionBox = (await primary.boundingBox())!;
        const deleteBox = (await separated.boundingBox())!;
        expect(deleteBox.y).toBeGreaterThan(actionBox.y + actionBox.height);
        expect(deleteBox.x + deleteBox.width).toBeLessThanOrEqual(page.viewportSize()!.width);
        await page.screenshot({ path: info.outputPath('properties.png') });

        for (const exit of ['Escape', 'Enter']) {
          await page.keyboard.press('Tab');
          await expect(primary.getByRole('button').nth(1)).toBeFocused();
          await page.keyboard.press('Tab');
          await expect(primary.getByRole('button').nth(2)).toBeFocused();
          await page.keyboard.press('Tab');
          await expect(remove).toBeFocused();
          await page.keyboard.press('Enter');
          await expect(confirmation).toContainText(id);
          await expect(confirmation.getByRole('button', { name: ru ? 'Отмена' : 'Cancel', exact: true })).toBeFocused();
          await page.keyboard.press(exit);
          await expect(confirmation).toHaveCount(0);
          await expect(remove).toBeFocused();
          await close.focus();
        }
        await page.keyboard.press('Escape');
        await expect(properties).toHaveCount(0);
        await expect(target).toBeFocused();
        expect(mutations).toEqual([]);
        expect(await (await page.request.get(record, { headers })).json()).toEqual(before);
      } finally {
        ({ revision } = await (await page.request.get(settings, { headers })).json());
        expect((await page.request.post(settings, {
          headers, data: { operation: 'reset_category', category: 'appearance', revision },
        })).ok()).toBe(true);
      }
    });
  }
}

test('Corrective 01 · library roles in properties', async ({ page, browser, baseURL }) => {
  const origin = baseURL!;
  const headers = await libraryHeaders(page, origin);
  const post = async (url: string, data: object) => {
    const response = await page.request.post(url, {
      headers, data: { ...data, operation_id: randomUUID(), confirmed: true },
    });
    expect(response.ok()).toBe(true);
    return response.json();
  };
  const endpoint = '/api/auth/library';
  const seed = await page.request.post(endpoint + '/location-types/query', { headers, data: { q: 'Территория' } });
  const { id } = (await seed.json()).items[0];
  for (const role of ['operator', 'auditor'] as const) {
    const login = 'c01-' + randomUUID().slice(0, 8);
    const initial = 'isolated-initial-' + randomUUID();
    const admin = '/api/auth/administration';
    const { group_id } = await post(admin, { action: 'create_user', login, initial_password: initial });
    expect(await post(admin, { action: 'set_app_access', group_id, granted: true })).toMatchObject({ status: 'applied' });
    expect(await post(endpoint + '/operations', { action: 'assign', group_id, role, expected_revision: null }))
      .toMatchObject({ status: 'applied' });
    const context = await browser.newContext({ baseURL, viewport: page.viewportSize() });
    try {
      const member = await context.newPage();
      const requestHeaders = { origin, 'X-NetMap-CSRF': '1' };
      const loginResult = await member.request.post('/api/auth/login', { headers: requestHeaders,
        data: { login, password: initial } });
      expect((await loginResult.json()).state).toBe('password_change_required');
      const changed = await member.request.post('/api/auth/password', { headers: requestHeaders,
        data: { current_password: initial, new_password: 'isolated-password-' + randomUUID() } });
      expect((await changed.json()).state).toBe('authenticated');
      await member.goto(locations + '?id=' + id);
      const properties = member.getByRole('dialog', { name: 'Свойства типа местоположения', exact: true });
      await expect(properties.getByLabel('UUID')).toHaveValue(id);
      await expect(button(member, 'Закрыть свойства')).toBeFocused();
      await expect(properties.locator('.port-properties-delete')).toHaveCount(0);
      await expect(properties.getByRole('button', { name: 'Удалить', exact: true })).toHaveCount(0);
      const actions = properties.locator('.workspace-actions').getByRole('button');
      await expect(actions).toHaveText(role === 'operator' ? ['Закрыть свойства', 'Изменить', 'Архивировать']
        : ['Закрыть свойства']);
    } finally {
      await context.close();
    }
  }
});
