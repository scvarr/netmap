import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';

const locations = '/catalogs/location-types';
const cables = '/catalogs/cable-types';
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

      const catalog = theme === 'light' ? locations : cables;
      const catalogName = theme === 'light' ? 'Территория' : 'Коаксиальный кабель';
      const endpoint = '/api/auth/library/' + catalog.split('/').at(-1);
      const ru = locale === 'ru';
      const propertiesTitle = theme === 'light' ? (ru ? 'Свойства типа местоположения' : 'Location type properties')
        : (ru ? 'Свойства типа кабеля' : 'Cable type properties');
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

test('AC-03/07/08 · independent catalog tabs, compact rows and cable modes', async ({ page }, info) => {
  const dialog = page.getByRole('dialog');
  const name = dialog.getByLabel('Название', { exact: true });
  const locationName = 'Зона ' + randomUUID();
  const cableName = 'Контрольный кабель ' + randomUUID();
  const locationTab = page.getByRole('tabpanel', { name: 'Типы местоположений', exact: true });
  const cableTab = page.getByRole('tabpanel', { name: 'Типы кабелей', exact: true });
  const save = async () => {
    await button(page, 'Продолжить').click();
    await expect(button(page, 'Подтвердить')).toBeFocused();
    await button(page, 'Подтвердить').press('Enter');
  };

  await button(page, 'Справочники').press('Enter');
  await button(page, 'Типы местоположений').press('Enter');
  await expect(page).toHaveURL(locations);
  await button(page, 'Создать').click();
  await name.fill(locationName);
  await dialog.getByLabel('Описание').fill('Проверка классификации');
  await save();
  await expect(dialog).toHaveCount(0);
  await locationTab.getByRole('searchbox').fill(locationName);
  const locationProps = button(page, 'Свойства типа местоположения · ' + locationName);
  await expect(locationProps).toBeVisible();
  await expect(locationProps).toBeEnabled();
  await locationProps.press('Enter');
  await expect(page).toHaveURL(/\/catalogs\/location-types\?id=[0-9a-f-]{36}$/);
  const locationId = new URL(page.url()).searchParams.get('id')!;
  await expect(dialog.getByLabel('UUID')).toHaveValue(locationId);
  await page.keyboard.press('Escape');
  await expect(locationProps).toBeFocused();

  await button(page, 'Справочники').click();
  await button(page, 'Типы кабелей').click();
  await expect(page).toHaveURL(cables);
  await expect(cableTab.getByRole('searchbox')).toHaveValue('');
  await expect(cableTab.getByRole('table')).toContainText('Неприменим');
  await button(page, 'Создать').click();
  await name.fill(cableName);
  const mode = dialog.getByLabel('Начальный оптический режим');
  const medium = dialog.getByRole('combobox', { name: 'Среда', exact: true });
  await expect(mode).toHaveCount(0);
  await medium.selectOption('FIBER');
  await mode.selectOption('SM');
  await medium.selectOption('COPPER');
  await expect(mode).toHaveCount(0);
  await medium.selectOption('FIBER');
  await expect(mode).toHaveValue('');
  await page.screenshot({ path: info.outputPath('cable-editor-ru.png') });
  await save();
  await expect(dialog).toHaveCount(0);
  await cableTab.getByRole('searchbox').fill(cableName);
  const cableProps = button(page, 'Свойства типа кабеля · ' + cableName);
  await expect(cableProps).toBeVisible();
  await expect(cableTab.getByRole('table')).toContainText('Неизвестен');
  const facetTrigger = cableTab.getByRole('button', { name: /^Начальный оптический режим · Фильтр/ });
  await facetTrigger.click();
  await expect(page.getByRole('dialog').getByRole('checkbox', { name: 'Неизвестен', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(facetTrigger).toBeFocused();
  await page.screenshot({ path: info.outputPath('cable-list-ru.png') });

  await page.getByRole('tab', { name: 'Типы местоположений', exact: true }).click();
  await expect(locationTab.getByRole('searchbox')).toHaveValue(locationName);
  await page.screenshot({ path: info.outputPath('location-list-ru.png') });
  await page.getByRole('tab', { name: 'Типы кабелей', exact: true }).click();
  await expect(cableTab.getByRole('searchbox')).toHaveValue(cableName);
  await button(page, 'Справочники').click();
  await button(page, 'Типы кабелей').click();
  await expect(page.getByRole('tab', { name: 'Типы кабелей', exact: true })).toHaveCount(1);
  await expect(cableProps).toBeEnabled();
  await cableProps.press('Enter');
  await expect(page).toHaveURL(/\/catalogs\/cable-types\?id=[0-9a-f-]{36}$/);
  const cableId = new URL(page.url()).searchParams.get('id')!;
  await expect(dialog.getByLabel('UUID')).toHaveValue(cableId);
  await page.goBack();
  await expect(dialog).toHaveCount(0);
  await page.goForward();
  await expect(dialog.getByLabel('UUID')).toHaveValue(cableId);
  await page.reload();
  await expect(dialog.getByLabel('UUID')).toHaveValue(cableId);
  await expect(dialog).toContainText('Неизвестен');
});

test('AC-06/08 · recover original confirmation and reconfirm unsaved edits after a conflict', async ({ page, baseURL }, info) => {
  const origin = baseURL!;
  const identity = await (await page.request.get('/api/auth/protected', { headers: { origin } })).json();
  const headers = { origin, 'X-NetMap-CSRF': '1', 'X-NetMap-Settings-Context': identity.settings_context };
  const endpoint = '/api/auth/library/cable-types';
  const dialog = page.getByRole('dialog');
  try {
    await button(page, 'Настройки').click();
    for (const [field, value] of [['theme', 'dark'], ['locale', 'en']]) {
      const saved = page.waitForResponse((response) =>
        response.url().endsWith('/api/auth/settings') && response.request().method() === 'POST');
      await page.locator('[id="setting-ui.' + field + '"]').selectOption(value);
      expect((await saved).ok()).toBe(true);
    }
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await page.goto(cables);
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(page.getByRole('table')).toContainText('Not applicable');
    await page.screenshot({ path: info.outputPath('cable-list-en-dark.png') });
    const name = 'Optical ' + randomUUID();
    await button(page, 'Create').click();
    await dialog.getByLabel('Name', { exact: true }).fill(name);
    await dialog.getByRole('combobox', { name: 'Medium', exact: true }).selectOption('FIBER');
    await dialog.getByLabel('Initial optical mode').selectOption('MM');
    let intent = '';
    let posts = 0;
    await page.route('**' + endpoint + '/operations', async (route) => {
      const body = route.request().postDataJSON();
      expect(body.data).toMatchObject({ medium: 'FIBER', fiber_type: 'MM' });
      expect((await route.fetch()).ok()).toBe(true);
      intent = body.operation_id;
      posts++;
      await route.abort('failed');
    }, { times: 1 });
    await button(page, 'Continue').click();
    await button(page, 'Confirm').click();
    await expect(dialog).toContainText('The outcome is still unknown.');
    const receipt = page.waitForRequest((request) => request.url().endsWith('/operations/' + intent));
    await page.reload();
    expect((await receipt).method()).toBe('GET');
    await expect(page.getByRole('status').filter({ hasText: 'Change saved.' })).toBeVisible();
    expect(posts).toBe(1);
    await page.getByRole('searchbox', { name: 'Search by name' }).fill(name);
    const properties = button(page, 'Cable type properties · ' + name);
    await properties.click();
    const id = await dialog.getByLabel('UUID').inputValue();
    await button(page, 'Edit').click();
    await dialog.getByLabel('Description').fill('Kept draft');
    const current = await (await page.request.get(endpoint + '/' + id, { headers })).json();
    const remote = await page.request.post(endpoint + '/operations', {
      headers, data: { action: 'edit', id, expected_revision: current.revision, operation_id: randomUUID(),
        confirmed: true, data: { name, color: current.color, medium: 'FIBER', fiber_type: 'SM' } },
    });
    expect((await remote.json()).status).toBe('applied');
    await button(page, 'Continue').click();
    await button(page, 'Confirm').click();
    await button(page, 'Review current record').click();
    await expect(dialog).toContainText('Fiber · SM');
    await button(page, 'Continue with my input').click();
    await expect(dialog.getByLabel('Description')).toHaveValue('Kept draft');
    await expect(dialog.getByLabel('Initial optical mode')).toHaveValue('MM');
    await button(page, 'Continue').click();
    await button(page, 'Confirm').click();
    await expect(dialog).toContainText('Kept draft');
    await expect(dialog.getByLabel('UUID')).toHaveValue(id);
  } finally {
    const { revision } = await (await page.request.get('/api/auth/settings', { headers })).json();
    expect((await page.request.post('/api/auth/settings', {
      headers, data: { operation: 'reset_category', category: 'appearance', revision },
    })).ok()).toBe(true);
  }
});
