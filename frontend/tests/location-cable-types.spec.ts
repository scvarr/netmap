import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';

const locations = '/catalogs/location-types';
const cables = '/catalogs/cable-types';
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

test.beforeEach(async ({ page, baseURL }) => {
  const login = process.env.NETMAP_R0201_TEST_LOGIN;
  const password = process.env.NETMAP_R0201_TEST_PASSWORD;
  test.skip(!login || !password, 'Supply a library administrator on the isolated browser project.');
  const response = await page.request.post('/api/auth/login', {
    headers: { origin: baseURL!, 'X-NetMap-CSRF': '1' }, data: { login, password },
  });
  expect((await response.json()).state).toBe('authenticated');
  const identity = await (await page.request.get('/api/auth/protected', { headers: { origin: baseURL! } })).json();
  const headers = { origin: baseURL!, 'X-NetMap-CSRF': '1', 'X-NetMap-Settings-Context': identity.settings_context };
  const { revision } = await (await page.request.get('/api/auth/settings', { headers })).json();
  expect((await page.request.post('/api/auth/settings', {
    headers, data: { operation: 'reset_category', category: 'appearance', revision },
  })).ok()).toBe(true);
  await page.goto('/start');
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
