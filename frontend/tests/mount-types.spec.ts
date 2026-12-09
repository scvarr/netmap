import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';

const portPath = '/catalogs/module-port-types';
const bayPath = '/catalogs/module-bay-types';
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

test('AC-08 · independent catalog context and exact properties outside the current page', async ({ page }, info) => {
  await button(page, 'Справочники').press('Enter');
  await button(page, 'Типы мест трансиверов').press('Enter');
  await expect(page).toHaveURL(portPath);
  const search = page.getByRole('searchbox', { name: 'Поиск по названию' });
  await search.fill('XENPAK');
  const properties = button(page, 'Свойства типа места трансивера · XENPAK');
  await expect(properties).toBeVisible();
  await button(page, 'Описание · XENPAK').press('Enter');
  await expect(page.getByRole('region', { name: 'Описание · XENPAK' })).toBeVisible();
  await page.keyboard.press('Escape');
  await properties.press('Enter');
  const exact = new URL(page.url()).searchParams.get('id');
  expect(exact).toBeTruthy();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('UUID')).toHaveValue(exact!);
  await page.goBack();
  await expect(dialog).toHaveCount(0);
  await expect(properties).toBeFocused();
  await page.goForward();
  await expect(dialog.getByLabel('UUID')).toHaveValue(exact!);
  await page.reload();
  await expect(dialog.getByLabel('UUID')).toHaveValue(exact!);
  await page.keyboard.press('Escape');
  await expect(search).toHaveValue('XENPAK');

  await button(page, 'Справочники').click();
  await button(page, 'Типы мест плат').click();
  await expect(page).toHaveURL(bayPath);
  await expect(search).toHaveValue('');
  await search.fill('PCIe x16');
  await expect(button(page, 'Свойства типа места платы · PCIe x16')).toBeVisible();
  await page.getByRole('tab', { name: 'Типы мест трансиверов', exact: true }).click();
  await expect(search).toHaveValue('XENPAK');
  await page.getByRole('tab', { name: 'Типы мест плат', exact: true }).click();
  await expect(search).toHaveValue('PCIe x16');
  await expect(page.getByRole('tab', { name: 'Типы мест плат', exact: true })).toHaveCount(1);
  await search.clear();
  await expect(page.getByRole('table')).toContainText('AdvancedTCA');
  await page.screenshot({ path: info.outputPath('module-bay-types.png') });

  await page.getByRole('tab', { name: 'Типы мест трансиверов', exact: true }).click();
  await expect(search).toHaveValue('XENPAK');
  await search.fill('SFP');
  await expect(button(page, 'Свойства типа места трансивера · SFP')).toBeVisible();
  await expect(properties).toHaveCount(0);
  await page.evaluate((id) => history.replaceState(history.state, '', '?id=' + id), exact);
  await page.reload();
  await expect(dialog.getByLabel('UUID')).toHaveValue(exact!);
  await expect(search).toHaveValue('SFP');
  await dialog.getByRole('button', { name: 'Изменить', exact: true }).click();
  await expect(dialog.locator('input[name=name]')).toHaveValue('XENPAK');
  await expect(dialog.getByLabel('Среда')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(dialog.getByLabel('UUID')).toHaveValue(exact!);
});

test('AC-06 · lost reply is recovered using the original mount intent', async ({ page }) => {
  await page.goto(bayPath);
  const name = 'R02-02A browser ' + randomUUID();
  const operationPath = '/api/auth/library/module-bay-types/operations';
  let operation: string | undefined;
  let count = 0;
  await page.route('**' + operationPath, async (route) => {
    const response = await route.fetch();
    expect(response.ok()).toBe(true);
    operation = route.request().postDataJSON().operation_id;
    count++;
    await route.abort('failed');
  });
  await button(page, 'Создать').click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('input[name=name]').fill(name);
  await dialog.getByRole('button', { name: 'Продолжить', exact: true }).click();
  await dialog.getByRole('button', { name: 'Подтвердить', exact: true }).click();
  await expect(dialog.getByText('Исход пока неизвестен.', { exact: false })).toBeVisible();
  expect(operation).toBeTruthy();
  const receipt = page.waitForRequest((request) => request.url().endsWith('/api/auth/library/operations/' + operation));
  await page.reload();
  expect((await receipt).method()).toBe('GET');
  await expect(page.getByText('Изменение сохранено.', { exact: false })).toBeVisible();
  await page.getByRole('searchbox', { name: 'Поиск по названию' }).fill(name);
  await expect(button(page, 'Свойства типа места платы · ' + name)).toHaveCount(1);
  expect(count).toBe(1);
});
