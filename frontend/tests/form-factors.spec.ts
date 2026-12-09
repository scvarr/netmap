import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';

const families = '/catalogs/mount-families';
const factors = '/catalogs/form-factors';
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

test.beforeEach(async ({ page, baseURL }) => {
  const login = process.env.NETMAP_R0201_TEST_LOGIN;
  const password = process.env.NETMAP_R0201_TEST_PASSWORD;
  test.skip(!login || !password, 'Supply a library administrator on the isolated browser project.');
  const response = await page.request.post('/api/auth/login', {
    headers: { origin: baseURL!, 'X-NetMap-CSRF': '1' }, data: { login, password },
  });
  expect((await response.json()).state).toBe('authenticated');
  await page.goto('/start');
});

test('AC-04, AC-08, AC-09 · create via paged selector; retain the archived reference', async ({ page, baseURL }, info) => {
  const suffix = randomUUID().slice(0, 8);
  const family = 'Семейство ' + suffix;
  const factor = 'Форм-фактор ' + suffix;
  const search = (catalog: string) => page.getByRole('tabpanel', { name: catalog, exact: true })
    .getByRole('searchbox', { name: 'Поиск по названию' });
  const familySearch = search('Монтажные семейства');
  const factorSearch = search('Форм-факторы');
  const dialog = page.getByRole('dialog');
  const name = dialog.locator('input[name=name]');
  const save = async () => {
    await dialog.getByRole('button', { name: 'Продолжить', exact: true }).click();
    await dialog.getByRole('button', { name: 'Подтвердить', exact: true }).click();
  };

  await button(page, 'Справочники').press('Enter');
  await button(page, 'Монтажные семейства').press('Enter');
  await expect(page).toHaveURL(families);
  await button(page, 'Создать').click();
  await name.fill(family);
  await save();
  await expect(dialog).toHaveCount(0);
  await familySearch.fill(family);
  await expect(button(page, 'Свойства монтажного семейства · ' + family)).toBeVisible();
  await page.screenshot({ path: info.outputPath('mount-families-ru.png') });

  await button(page, 'Справочники').click();
  await button(page, 'Форм-факторы').click();
  await expect(factorSearch).toHaveValue('');
  await button(page, 'Создать').click();
  await name.fill(factor);
  await dialog.getByLabel('Ширина, мм').fill('482,600');
  await dialog.getByLabel('Высота, мм').fill('44,45');
  await dialog.getByRole('button', { name: 'Выбрать семейство', exact: true }).click();
  const selector = dialog.getByRole('combobox', { name: 'Найти монтажное семейство' });
  await selector.fill(family);
  await expect(page.getByRole('option', { name: family, exact: true })).toBeVisible();
  await selector.press('ArrowDown');
  await selector.press('Enter');
  await expect(selector).toHaveCount(0);
  await expect(name).toHaveValue(factor);
  await page.screenshot({ path: info.outputPath('form-factor-editor-ru.png') });
  await save();
  await expect(dialog).toHaveCount(0);
  await factorSearch.fill(factor);
  const properties = button(page, 'Свойства форм-фактора · ' + factor);
  await expect(properties).toBeVisible();
  const familyFilter = page.getByRole('button', { name: /^Монтажное семейство · Фильтр/ });
  await familyFilter.click();
  const facet = page.getByRole('dialog', { name: 'Монтажное семейство' });
  await expect(facet.getByRole('checkbox', { name: family, exact: true })).toBeChecked();
  await page.keyboard.press('Escape');
  await expect(familyFilter).toBeFocused();
  await properties.press('Enter');
  const uuid = new URL(page.url()).searchParams.get('id')!;
  await expect(dialog.getByLabel('UUID')).toHaveValue(uuid);
  await expect(dialog).toContainText('482,6');
  const familyProperty = dialog.getByText(new RegExp(family + ' · [0-9a-f-]{36}'));
  await expect(familyProperty).toBeVisible();
  const familyId = (await familyProperty.textContent())!.split(' · ').at(-1)!;
  await page.goBack();
  await expect(dialog).toHaveCount(0);
  await expect(properties).toBeFocused();
  await page.goForward();
  await expect(dialog.getByLabel('UUID')).toHaveValue(uuid);
  await page.reload();
  await expect(dialog.getByLabel('UUID')).toHaveValue(uuid);
  await page.keyboard.press('Escape');

  // Reload creates a fresh workbench. Reopen the family tab and then switch back by tab identity.
  await button(page, 'Справочники').click();
  await button(page, 'Монтажные семейства').click();
  await familySearch.fill(family);
  await button(page, 'Архивировать · ' + family).click();
  await dialog.getByRole('button', { name: 'Подтвердить', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole('tab', { name: 'Форм-факторы', exact: true }).click();
  await expect(factorSearch).toHaveValue(factor);
  await expect(page.getByRole('table')).toContainText('В архиве');
  const familyCell = page.getByRole('cell').filter({ hasText: family });
  await expect(familyCell.locator('[title]')).toHaveAttribute('title', family + ' · В архиве');
  await expect(familyCell).toHaveText(family + 'В архиве');
  await properties.click();
  await expect(dialog).toContainText(family);
  await dialog.getByRole('button', { name: 'Изменить', exact: true }).click();
  await expect(dialog).toContainText(family);
  await expect(dialog).toContainText('В архиве');
  await dialog.getByLabel('Описание').fill('Сохранённая связь');
  await save();
  await expect(dialog).toContainText('Сохранённая связь');
  await expect(page).toHaveURL(factors + '?id=' + uuid);

  const identity = await (await page.request.get('/api/auth/protected', { headers: { origin: baseURL! } })).json();
  const duplicateResponse = await page.request.post('/api/auth/library/mount-families/operations', {
    headers: { origin: baseURL!, 'X-NetMap-CSRF': '1', 'X-NetMap-Settings-Context': identity.settings_context },
    data: { action: 'create', operation_id: randomUUID(), confirmed: true, data: { name: family } },
  });
  const duplicate = await duplicateResponse.json();
  expect(duplicate.status).toBe('applied');
  await page.reload();
  await expect(dialog.getByLabel('UUID')).toHaveValue(uuid);
  await page.keyboard.press('Escape');
  const archivedLabel = family + ' · В архиве · ' + familyId.slice(0, 8);
  await expect(familyCell.locator('[title]')).toHaveAttribute('title', archivedLabel);
  await familyFilter.click();
  await expect(facet.getByRole('checkbox', { name: archivedLabel, exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await button(page, 'Создать').click();
  await dialog.getByRole('button', { name: 'Выбрать семейство', exact: true }).click();
  await selector.fill(family);
  await expect(page.getByRole('option', { name: family + ' · ' + duplicate.id.slice(0, 8), exact: true })).toBeVisible();
  await expect(page.getByRole('option', { name: archivedLabel, exact: true })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('mount-family-disambiguation.png') });
});

test('AC-02, AC-07, AC-09 · exact EN input and recovery of a lost confirmation', async ({ page, baseURL }, info) => {
  const origin = baseURL!;
  const identity = await (await page.request.get('/api/auth/protected', { headers: { origin } })).json();
  const headers = { origin, 'X-NetMap-CSRF': '1', 'X-NetMap-Settings-Context': identity.settings_context };
  try {
    await button(page, 'Настройки').click();
    await page.locator('[id="setting-ui.theme"]').selectOption('dark');
    await page.locator('[id="setting-ui.locale"]').selectOption('en');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await page.goto(factors);
    await expect(page.getByRole('table')).toContainText('44.45');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.screenshot({ path: info.outputPath('form-factors-en-dark.png') });
    const name = 'Exact decimal ' + randomUUID();
    const dialog = page.getByRole('dialog');
    await button(page, 'Create').click();
    await dialog.getByLabel('Name', { exact: true }).fill(name);
    await dialog.getByLabel('Width, mm').fill('999999999.999');
    await dialog.getByLabel('Height, mm').fill('0.0001');
    await dialog.getByRole('button', { name: 'Continue', exact: true }).click();
    await expect(dialog.getByText('Enter a number', { exact: false })).toBeVisible();
    await dialog.getByLabel('Height, mm').fill('0.001');
    let intent = '';
    let posts = 0;
    await page.route('**/api/auth/library/form-factors/operations', async (route) => {
      const body = route.request().postDataJSON();
      expect(body.data).toMatchObject({ width_mm: '999999999.999', height_mm: '0.001', mount_family_id: null });
      expect((await route.fetch()).ok()).toBe(true);
      intent = body.operation_id;
      posts++;
      await route.abort('failed');
    });
    await dialog.getByRole('button', { name: 'Continue', exact: true }).click();
    await dialog.getByRole('button', { name: 'Confirm', exact: true }).click();
    await expect(dialog.getByText('The outcome is still unknown.', { exact: false })).toBeVisible();
    const read = page.waitForRequest((request) => request.url().endsWith('/operations/' + intent));
    await page.reload();
    expect((await read).method()).toBe('GET');
    await expect(page.getByText('Change saved.', { exact: false })).toBeVisible();
    await page.getByRole('searchbox', { name: 'Search by name' }).fill(name);
    await expect(button(page, 'Form factor properties · ' + name)).toHaveCount(1);
    expect(posts).toBe(1);
  } finally {
    const { revision } = await (await page.request.get('/api/auth/settings', { headers })).json();
    expect((await page.request.post('/api/auth/settings', {
      headers, data: { operation: 'reset_category', category: 'appearance', revision },
    })).ok()).toBe(true);
  }
});
