import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';

const portPath = '/catalogs/port-types';
const cablePath = '/catalogs/cable-types';
const library = '/api/auth/library';
const ports = library + '/port-types';
const cables = library + '/cable-types';
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const fixtureSearch = new WeakMap<Page, string>();

async function signIn(page: Page, origin: string, locale: 'ru' | 'en', theme: 'light' | 'dark') {
  const login = process.env.NETMAP_R0201_TEST_LOGIN;
  const password = process.env.NETMAP_R0201_TEST_PASSWORD;
  test.skip(!login || !password, 'Supply a library administrator on the isolated browser project.');
  const request = { origin, 'X-NetMap-CSRF': '1' };
  const session = await page.request.post('/api/auth/login', { headers: request, data: { login, password } });
  expect((await session.json()).state).toBe('authenticated');
  const identity = await (await page.request.get('/api/auth/protected', { headers: request })).json();
  const headers = { ...request, 'X-NetMap-Settings-Context': identity.settings_context as string };
  const settings = '/api/auth/settings';
  let { revision } = await (await page.request.get(settings, { headers })).json();
  for (const [id, value] of [['ui.theme', theme], ['ui.locale', locale]]) {
    const response = await page.request.post(settings, { headers, data: { operation: 'set', id, value, revision } });
    expect(response.ok()).toBe(true);
    ({ revision } = await response.json());
  }
  return headers;
}

test.afterEach(async ({ page, baseURL }) => {
  const origin = baseURL!;
  const request = { origin, 'X-NetMap-CSRF': '1' };
  const identity = await page.request.get('/api/auth/protected', { headers: request });
  if (!identity.ok()) return;
  const headers = { ...request, 'X-NetMap-Settings-Context': (await identity.json()).settings_context as string };
  const settings = '/api/auth/settings';
  const { revision } = await (await page.request.get(settings, { headers })).json();
  const reset = await page.request.post(settings, { headers, data: { operation: 'reset_category', category: 'appearance', revision } });
  expect(reset.ok()).toBe(true);
  const q = fixtureSearch.get(page);
  if (!q) return;
  for (const endpoint of [ports, cables]) {
    const records = await page.request.post(endpoint + '/query', { headers, data: { q, size: 100 } });
    expect(records.ok()).toBe(true);
    for (const { id, revision } of (await records.json()).items) {
      const deleted = await page.request.post((endpoint === ports ? library : endpoint) + '/operations', {
        headers, data: { action: 'delete', id, expected_revision: revision, operation_id: randomUUID(), confirmed: true },
      });
      expect((await deleted.json()).status).toBe('applied');
    }
  }
});

for (const locale of ['ru', 'en'] as const) {
  test(`one set across both editors, search and pagination (${locale})`, async ({ page, baseURL }, info) => {
    const ru = locale === 'ru';
    const headers = await signIn(page, baseURL!, locale, ru ? 'light' : 'dark');
    const prefix = 'D' + randomUUID().slice(0, 7);
    fixtureSearch.set(page, prefix);
    const name = prefix + ' Termination';
    const createdNames: string[] = [];
    for (let index = 1; index <= 27; index++) {
      const name = prefix + ' Cable ' + index.toString().padStart(2, '0');
      createdNames.push(name);
      const response = await page.request.post(cables + '/operations', { headers, data: {
        action: 'create', operation_id: randomUUID(), confirmed: true,
        data: { name, color: '#426E99', medium: 'COPPER', fiber_type: null },
      } });
      expect((await response.json()).status).toBe('applied');
    }

    await page.goto(portPath);
    await expect(page.locator('html')).toHaveAttribute('lang', locale);
    await expect(page.locator('html')).toHaveAttribute('data-theme', ru ? 'light' : 'dark');
    const create = ru ? 'Создать' : 'Create';
    await button(page, create).click();
    const editor = page.getByRole('dialog', { name: create, exact: true });
    const nameField = editor.getByRole('textbox', { name: ru ? 'Название' : 'Name', exact: true });
    await expect(nameField).toBeFocused();
    await nameField.fill(name);
    const search = editor.getByRole('searchbox', { name: ru ? 'Поиск по применимости' : 'Search applicability' });
    await search.fill(prefix);
    const first = editor.getByRole('checkbox', { name: createdNames[0], exact: true });
    await first.focus();
    await page.keyboard.press('Space');
    await expect(first).toBeChecked();
    await editor.getByRole('button', { name: ru ? 'Далее' : 'Next', exact: true }).click();
    await editor.getByRole('button', { name: ru ? 'Выбрать страницу' : 'Select page', exact: true }).click();
    await search.fill('absent choice');
    await expect(editor.getByText(ru ? 'Выбрано: 3' : 'Selected: 3', { exact: true })).toBeVisible();
    await search.fill('');
    await editor.getByRole('button', { name: ru ? 'Выбранные' : 'Selected', exact: true }).click();
    await expect(first).toBeChecked();
    await editor.getByRole('checkbox', { name: createdNames[25], exact: true }).press('Space');
    await expect(editor.getByRole('checkbox', { name: createdNames[26], exact: true })).toBeFocused();
    await expect(editor.getByText(ru ? 'Выбрано: 2' : 'Selected: 2', { exact: true })).toBeVisible();
    await search.focus();
    await page.screenshot({ path: info.outputPath('editor.png') });
    await editor.getByRole('button', { name: ru ? 'Продолжить' : 'Continue', exact: true }).click();
    const confirm = editor.getByRole('button', { name: ru ? 'Подтвердить' : 'Confirm', exact: true });
    await expect(confirm).toBeFocused();
    await expect(editor).toContainText(ru ? 'Разрешения: добавить 2, снять 0.' : 'Permissions: add 2, remove 0.');
    await confirm.press('Enter');
    await expect(editor).toHaveCount(0);

    const cableList = await page.request.post(cables + '/query', { headers, data: { q: createdNames[0] } });
    const [cable] = (await cableList.json()).items;
    await page.goto(cablePath + '?id=' + cable.id);
    const properties = page.getByRole('dialog', {
      name: ru ? 'Свойства типа кабеля' : 'Cable type properties', exact: true,
    });
    await expect(properties.getByText(name, { exact: true })).toBeVisible();
    await page.screenshot({ path: info.outputPath('properties.png') });
    await properties.getByRole('button', { name: ru ? 'Изменить' : 'Edit', exact: true }).click();
    const edit = page.getByRole('dialog', { name: ru ? 'Изменить' : 'Edit', exact: true });
    await edit.getByRole('button', { name: ru ? 'Выбранные' : 'Selected', exact: true }).click();
    await edit.getByRole('checkbox', { name, exact: true }).press('Space');
    await expect(edit.getByRole('searchbox', { name: ru ? 'Поиск по применимости' : 'Search applicability' })).toBeFocused();
    await edit.getByRole('button', { name: ru ? 'Продолжить' : 'Continue', exact: true }).click();
    await edit.getByRole('button', { name: ru ? 'Подтвердить' : 'Confirm', exact: true }).click();
    await expect(properties.getByText(ru ? 'Нет подходящих типов.' : 'No matching types.', { exact: true })).toBeVisible();

    const portList = await page.request.post(ports + '/query', { headers, data: { q: name } });
    const [port] = (await portList.json()).items;
    const reverse = await page.request.post(ports + '/applicability/query', {
      headers, data: { view: 'assigned', source_id: port.id },
    });
    const remaining = (await reverse.json()).items;
    expect(remaining).toHaveLength(1);
    const [{ id: linkedId, name: linkedName, revision }] = remaining;
    expect(linkedName).toBe(createdNames[26]);
    const archived = await page.request.post(cables + '/operations', { headers, data: {
      action: 'archive', id: linkedId, expected_revision: revision, operation_id: randomUUID(), confirmed: true,
    } });
    expect((await archived.json()).status).toBe('applied');

    await page.goto(portPath + '?id=' + port.id);
    const portProperties = page.getByRole('dialog', { name: ru ? 'Свойства типа окончания' : 'Termination type properties' });
    const archivedChoice = portProperties.getByRole('listitem').filter({ hasText: linkedName });
    await expect(archivedChoice).toContainText(ru ? 'В архиве' : 'Archived');
    await portProperties.getByRole('button', { name: ru ? 'Изменить' : 'Edit', exact: true }).click();
    await edit.getByRole('combobox', { name: ru ? 'Среда' : 'Medium' }).selectOption('FIBER');
    await expect(edit).toContainText(ru ? 'При сохранении связи с прежней средой будут сняты.'
      : 'Saving will remove assignments for the previous medium.');
    await edit.getByRole('button', { name: ru ? 'Продолжить' : 'Continue', exact: true }).click();
    await expect(edit).toContainText(ru ? 'Разрешения: добавить 0, снять 1.' : 'Permissions: add 0, remove 1.');
    await edit.getByRole('button', { name: ru ? 'Подтвердить' : 'Confirm', exact: true }).click();
    await expect(portProperties.getByText(ru ? 'Нет подходящих типов.' : 'No matching types.', { exact: true })).toBeVisible();
  });
}

test('conflict keeps the draft and reads the outcome of an interrupted response', async ({ page, baseURL }) => {
  const headers = await signIn(page, baseURL!, 'en', 'light');
  const suffix = randomUUID().slice(0, 7);
  fixtureSearch.set(page, suffix);
  const data = { name: 'Draft Port ' + suffix, color: '#426E99', medium: 'COPPER', members: ['1'] };
  const cableData = { name: 'Draft Cable ' + suffix, color: '#426E99', medium: 'COPPER', fiber_type: null };
  async function mutate(endpoint: string, fields: object) {
    const response = await page.request.post(endpoint, {
      headers, data: { ...fields, operation_id: randomUUID(), confirmed: true },
    });
    expect(response.ok()).toBe(true);
    return response.json();
  }
  const port = await mutate(library + '/operations', { action: 'create', data });
  const cable = await mutate(cables + '/operations', { action: 'create', data: cableData });
  const record = await (await page.request.get(cables + '/' + cable.id, { headers })).json();
  await page.goto(portPath + '?id=' + port.id);
  const props = page.getByRole('dialog', { name: 'Termination type properties', exact: true });
  await props.getByRole('button', { name: 'Edit', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Edit', exact: true });
  await editor.getByRole('textbox', { name: 'Name', exact: true }).fill(data.name + ' edited');
  await editor.getByRole('searchbox', { name: 'Search applicability' }).fill(cableData.name);
  await editor.getByRole('checkbox', { name: cableData.name, exact: true }).check();
  await mutate(cables + '/operations', {
    action: 'edit', id: record.id, expected_revision: record.revision, data: cableData,
  });
  await editor.getByRole('button', { name: 'Continue', exact: true }).click();
  await editor.getByRole('button', { name: 'Confirm', exact: true }).click();
  await editor.getByRole('button', { name: 'Review current record', exact: true }).click();
  await editor.getByRole('button', { name: 'Continue with my input', exact: true }).click();
  await expect(editor.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue(data.name + ' edited');
  await editor.getByRole('button', { name: 'Selected', exact: true }).click();
  await expect(editor.getByRole('checkbox', { name: cableData.name, exact: true })).toBeChecked();
  await editor.getByRole('button', { name: 'Continue', exact: true }).click();
  let operation: string | undefined;
  await page.route('**/api/auth/library/operations', async (route) => {
    operation = route.request().postDataJSON().operation_id;
    expect((await route.fetch()).ok()).toBe(true);
    await route.abort();
  }, { times: 1 });
  await editor.getByRole('button', { name: 'Confirm', exact: true }).click();
  const outcome = page.waitForRequest((request) => !!operation && request.url().endsWith('/operations/' + operation));
  await editor.getByRole('button', { name: 'Check outcome', exact: true }).click();
  await outcome;
  await expect(props.getByText(cableData.name, { exact: true })).toBeVisible();
  await expect(props.getByText(data.name + ' edited', { exact: true })).toBeVisible();
});
