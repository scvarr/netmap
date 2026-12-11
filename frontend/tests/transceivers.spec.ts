import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';

const library = '/libraries/transceivers';
const endpoint = '/api/auth/library/transceiver-templates';
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const templateName = () => 'R02-03B ' + randomUUID();

test.beforeEach(async ({ page, baseURL }) => {
  const login = process.env.NETMAP_R0203B_TEST_LOGIN;
  const password = process.env.NETMAP_R0203B_TEST_PASSWORD;
  test.skip(!login || !password, 'Supply an active library administrator on the isolated browser project.');
  const response = await page.request.post('/api/auth/login', {
    headers: { origin: baseURL!, 'X-NetMap-CSRF': '1' }, data: { login, password },
  });
  expect((await response.json()).state).toBe('authenticated');
});

async function createThroughLibrary(page: Page, name: string) {
  await button(page, 'Создать трансивер').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Название', { exact: true }).fill(name);
  await dialog.getByRole('button', { name: 'Создать трансивер' }).click();
  await expect(page).toHaveURL(new RegExp(library + '/[0-9a-f-]{36}$'));
  await expect(page.getByRole('heading', { name, exact: true }).last()).toBeVisible();
}

test('R02-03M · manufacturer catalog, exact assignment and archived reference', async ({ page }, info) => {
  const english = info.project.name === 'mobile';
  const catalog = '/catalogs/manufacturers';
  const maker = 'R02-03M ' + randomUUID();
  const name = templateName();
  const text = (ru: string, en: string) => english ? en : ru;
  const unknown = text('Неизвестный', 'Unknown');
  await page.goto('/start');
  await button(page, 'Настройки').click();
  const theme = page.locator('[id="setting-ui.theme"]');
  const locale = page.locator('[id="setting-ui.locale"]');
  await theme.selectOption(english ? 'dark' : 'light');
  try {
    if (english) await locale.selectOption('en');
    await expect(page.locator('html')).toHaveAttribute('data-theme', english ? 'dark' : 'light');
    await expect(page.locator('html')).toHaveAttribute('lang', english ? 'en' : 'ru');
    await button(page, text('Справочники', 'Catalogs')).press('Enter');
    await button(page, text('Производители', 'Manufacturers')).press('Enter');
    await expect(page).toHaveURL(catalog);
    await button(page, text('Создать', 'Create')).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel(text('Название', 'Name'), { exact: true }).fill(maker);
    await dialog.getByRole('button', { name: text('Продолжить', 'Continue'), exact: true }).click();
    await dialog.getByRole('button', { name: text('Подтвердить', 'Confirm'), exact: true }).click();
    const properties = page.getByRole('button', {
      name: text('Свойства производителя', 'Manufacturer properties') + ' · ' + maker, exact: true,
    });
    await expect(properties).toBeVisible();
    await page.screenshot({ path: info.outputPath('manufacturers.png') });
    await page.goto(library);
    const transceiverCreate = text('Создать трансивер', 'Create transceiver');
    await button(page, transceiverCreate).click();
    await dialog.getByLabel(text('Название', 'Name'), { exact: true }).fill(name);
    const pick = text('Выбрать производителя', 'Choose a manufacturer');
    await dialog.getByRole('button', { name: pick }).click();
    const combo = dialog.getByRole('combobox', { name: text('Поиск производителя', 'Search manufacturers') });
    await expect(combo).toBeFocused();
    await expect(dialog.getByRole('option', { name: unknown, exact: true })).toBeVisible();
    await combo.fill(maker);
    const option = dialog.getByRole('option', { name: maker, exact: true });
    await expect(option).toBeVisible();
    await expect(option).toBeEnabled();
    await page.screenshot({ path: info.outputPath('manufacturer-selector.png') });
    await combo.press('ArrowDown');
    await combo.press('Enter');
    await expect(dialog.getByRole('button', { name: pick })).toBeFocused();
    await dialog.getByRole('button', { name: transceiverCreate }).click();
    await expect(page).toHaveURL(new RegExp(library + '/[0-9a-f-]{36}$'));
    const editorPath = page.url();
    const server = await api(page);
    const templateId = editorPath.split('/').at(-1)!;
    const initial = await server.get('/' + templateId);
    expect(initial.manufacturer.name).toBe(maker);

    await page.goto(catalog);
    await properties.click();
    await dialog.getByRole('button', { name: text('Архивировать', 'Archive'), exact: true }).click();
    await page.getByRole('button', { name: text('Подтвердить', 'Confirm'), exact: true }).click();
    await expect(dialog.getByText(text('В архиве', 'Archived'), { exact: true })).toBeVisible();
    await dialog.getByRole('button', { name: text('Где используется', 'Where used'), exact: true }).click();
    await expect(dialog.getByRole('button', { name, exact: true })).toBeVisible();
    await page.screenshot({ path: info.outputPath('manufacturer-uses.png') });
    await dialog.getByRole('button', { name, exact: true }).click();
    await expect(page).toHaveURL(editorPath);
    await expect(page.getByText(maker + ' · ' + text('В архиве', 'Archived'), { exact: true })).toBeVisible();
    await button(page, unknown).click();
    await button(page, text('Сохранить метаданные', 'Save metadata')).click();
    await expect(page.getByText(text('Метаданные сохранены.', 'Metadata saved.'), { exact: true })).toBeVisible();
    const updated = await server.get('/' + templateId);
    expect(updated.manufacturer_id).toBeNull();
    expect(updated.draft).toEqual(initial.draft);

    await button(page, text('К трансиверам', 'Back to transceivers')).click();
    await page.getByRole('searchbox', { name: text('Поиск трансиверов', 'Search transceivers') }).fill(name);
    const table = page.getByRole('table');
    await expect(table).toContainText(name);
    const column = text('Производитель', 'Manufacturer');
    await table.getByRole('button', { name: new RegExp('^' + column + ' · ') }).click();
    const filter = page.getByRole('dialog', { name: column, exact: true });
    await expect(filter.getByRole('checkbox', { name: unknown, exact: true })).toBeVisible();
    await filter.getByRole('checkbox', { name: text('Выбрать все значения', 'Select all values') }).uncheck();
    await filter.getByRole('checkbox', { name: unknown, exact: true }).check();
    await filter.getByRole('button', { name: text('По убыванию', 'Descending') }).click();
    const query = page.waitForRequest((request) => request.url().endsWith(endpoint + '/query') &&
      request.postDataJSON().sort === 'manufacturer');
    await filter.getByRole('button', { name: text('Применить', 'Apply') }).click();
    expect((await query).postDataJSON().filters.manufacturer).toEqual({ mode: 'include', values: [''] });
    await expect(table.getByRole('columnheader').filter({ hasText: column })).toHaveAttribute('aria-sort', 'descending');
    await expect(table.getByRole('row').filter({ hasText: name })).toContainText(unknown);

    await page.goto(catalog + '?' + new URLSearchParams({ id: initial.manufacturer_id }));
    await dialog.getByRole('button', { name: text('Разархивировать', 'Restore'), exact: true }).click();
    await page.getByRole('button', { name: text('Подтвердить', 'Confirm'), exact: true }).click();
    await expect(dialog.getByText(text('Активен', 'Active'), { exact: true })).toBeVisible();
    await dialog.getByRole('button', { name: text('Изменить', 'Edit'), exact: true }).click();
    await dialog.getByLabel(text('Название', 'Name'), { exact: true }).fill(maker + ' 2');
    await dialog.getByRole('button', { name: text('Продолжить', 'Continue'), exact: true }).click();
    await dialog.getByRole('button', { name: text('Подтвердить', 'Confirm'), exact: true }).click();
    await expect(dialog.getByText(maker + ' 2', { exact: true })).toBeVisible();
    await dialog.getByRole('button', { name: text('Удалить', 'Delete'), exact: true }).click();
    const confirm = page.getByRole('button', { name: text('Подтвердить', 'Confirm'), exact: true });
    await expect(confirm).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog.getByRole('button', { name: text('Удалить', 'Delete'), exact: true })).toBeFocused();
    await dialog.getByRole('button', { name: text('Удалить', 'Delete'), exact: true }).click();
    await confirm.click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole('searchbox', { name: text('Поиск по названию', 'Search by name') })).toBeFocused();
  } finally {
    await page.goto('/settings');
    await locale.selectOption('ru');
    await theme.selectOption('system');
    await expect(page.getByText(/Сохраняем личные настройки|Saving personal settings/)).toHaveCount(0);
  }
});

async function choose(page: Page, label: string, search: string, value: string) {
  await button(page, label).click();
  const combo = page.getByRole('combobox', { name: search });
  await expect(combo).toBeFocused();
  await combo.fill(value);
  await page.getByRole('option', { name: new RegExp('^' + value + '(?:$| · )') }).click();
  await expect(button(page, label)).toBeFocused();
}

async function api(page: Page) {
  const origin = new URL(page.url()).origin;
  const response = await page.request.get('/api/auth/protected');
  const { settings_context: context } = await response.json();
  const headers = { origin, 'X-NetMap-Settings-Context': context, 'X-NetMap-CSRF': '1' };
  async function get(suffix: string) {
    const result = await page.request.get(endpoint + suffix, { headers });
    expect(result.ok()).toBeTruthy();
    return result.json();
  }
  async function mutate(action: string, fields: { id?: string; expected_lifecycle_revision?: string } & Record<string, unknown>) {
    const lifecycle = fields.id && !fields.expected_lifecycle_revision
      ? { expected_lifecycle_revision: (await get('/' + fields.id)).lifecycle_revision } : {};
    const response = await page.request.post(endpoint + '/operations', {
      headers, data: { operation_id: randomUUID(), confirmed: true, action, ...lifecycle, ...fields },
    });
    expect(response.ok()).toBeTruthy();
    const result = await response.json();
    expect(result.status).toBe('applied');
    return result;
  }
  async function createPort(name: string) {
    const response = await page.request.post('/api/auth/library/operations', { headers, data: {
      operation_id: randomUUID(), confirmed: true, action: 'create',
      data: { name, color: '#426E99', medium: 'COPPER', members: ['1'] },
    } });
    expect(response.ok()).toBeTruthy();
    const result = await response.json();
    expect(result.status).toBe('applied');
    return result.id as string;
  }
  return { get, mutate, createPort };
}

async function fixture(page: Page, filled = false, portName?: string) {
  await page.goto(library);
  const server = await api(page);
  const name = templateName();
  const created = await server.mutate('create', { data: { name, model: 'Fixture SFP56' } });
  const id = created.id as string;
  if (filled) {
    const { items: mounts } = await server.get('/selectors/module-port-types?q=SFP');
    const port = portName ? await server.createPort(portName) : (await server.get('/selectors/port-types?q=RJ45')).items[0].id;
    await server.mutate('save_draft', {
      id, draft_id: created.draft_id, expected_generation: created.generation,
      data: { module_port_type_id: mounts.find((mount: { name: string }) => mount.name === 'SFP').id, port_type_id: port },
    });
  }
  await page.goto(library + '/' + id);
  await expect(page.getByRole('heading', { name, exact: true }).last()).toBeVisible();
  return { server, id, name };
}

test('AC-01–09 · Workbench, exact definitions, publish, and immutable history', async ({ page }, info) => {
  await page.goto('/start');
  const menu = button(page, 'Библиотеки');
  await expect(menu).toBeVisible();
  const commands = await page.locator('.app-navigation > *').allTextContents();
  expect(commands.findIndex((text) => text.includes('Справочники'))).toBeLessThan(commands.findIndex((text) => text.includes('Библиотеки')));
  expect(commands.findIndex((text) => text.includes('Библиотеки'))).toBeLessThan(commands.findIndex((text) => text.includes('Администрирование')));
  await menu.press('Enter');
  await button(page, 'Трансиверы').press('Enter');
  await expect(page).toHaveURL(library);
  const name = templateName();
  await createThroughLibrary(page, name);
  const editorPath = page.url();
  const model = page.getByLabel('Модель', { exact: true });
  const tech = page.getByLabel('Техническое примечание', { exact: true });
  await model.fill('SFP28 fixture');
  await tech.fill('Незавершённый состав');
  await button(page, 'Сохранить метаданные').click();
  await expect(page.getByText('Метаданные сохранены.', { exact: true })).toBeVisible();
  await expect(tech).toHaveValue('Незавершённый состав');
  await button(page, 'Сохранить черновик').click();
  await expect(page.getByText('Черновик сохранён.', { exact: true })).toBeVisible();
  await button(page, 'Проверить конструкцию').click();
  await expect(page.getByText('Для публикации выберите физическое окончание.')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await choose(page, 'Выбрать тип места', 'Поиск типов места', 'SFP');
  await choose(page, 'Выбрать физическое окончание', 'Поиск физических окончаний', 'LC Duplex');
  await page.locator('select[name="fiber_type"]').selectOption('SM');
  await choose(page, 'Выбрать физическое окончание', 'Поиск физических окончаний', 'RJ45');
  await expect(page.locator('select[name="fiber_type"]')).toBeDisabled();
  await expect(page.locator('select[name="fiber_type"]')).toHaveValue('');
  await expect(page.locator('dl').filter({ hasText: 'Каналы' })).toContainText('1');
  await page.getByLabel('Скорость, Мбит/с').fill('1000,5');
  await button(page, 'Справочник типов окончаний').click();
  await expect(page).toHaveURL(/\/catalogs\/port-types$/);
  await page.goBack();
  await expect(page).toHaveURL(editorPath);
  await expect(page.getByLabel('Скорость, Мбит/с')).toHaveValue('1000,5');
  await page.goForward();
  await expect(page).toHaveURL(/\/catalogs\/port-types$/);
  await page.getByRole('tab', { name: new RegExp(name) }).click();
  await expect(page.getByRole('tab', { name: new RegExp(name) })).toHaveCount(1);

  await button(page, 'Опубликовать').click();
  const confirmation = page.getByRole('dialog', { name: 'Подтверждение публикации' });
  await expect(confirmation).toContainText('Черновик сохранён.');
  await expect(confirmation).toContainText('1000,5');
  await expect(confirmation.getByRole('button', { name: 'Отмена' })).toBeFocused();
  await page.screenshot({ path: info.outputPath('publish-confirmation.png') });
  await page.keyboard.press('Escape');
  await expect(button(page, 'Опубликовать')).toBeFocused();
  const server = await api(page);
  const id = editorPath.split('/').at(-1)!;
  let state = await server.get('/' + id);
  expect(state.current).toBeNull();
  expect(state.draft.construction.speed_mbps).toBe(1000.5);
  expect(state.draft.construction.rx_wavelength_nm).toBeNull();
  await button(page, 'Опубликовать').click();
  await confirmation.getByRole('button', { name: 'Опубликовать' }).click();
  await expect(page.getByRole('heading', { name: 'Актуальная ревизия №1' })).toBeVisible();
  await expect(page).toHaveURL(editorPath);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Актуальная ревизия №1' })).toBeVisible();

  await button(page, 'Изменить').click();
  await expect(tech).toBeVisible();
  await expect(button(page, 'Выбрать тип места')).toHaveCount(0);
  await tech.fill('Вторая конструкция');
  await button(page, 'Опубликовать').click();
  await confirmation.getByRole('button', { name: 'Опубликовать' }).click();
  await expect(page.getByRole('heading', { name: 'Актуальная ревизия №2' })).toBeVisible();
  await button(page, 'История ревизий').click();
  await expect(button(page, 'Актуальная ревизия №2').locator('.transceiver-current-title')).toBeVisible();
  await expect(button(page, 'Историческая ревизия №1').locator('.transceiver-current-title')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('current-history-ru.png') });
  await button(page, 'Историческая ревизия №1').click();
  await expect(page.getByRole('heading', { name: 'Историческая ревизия №1' })).toBeVisible();
  await expect(page.getByText('Незавершённый состав')).toBeVisible();
  await expect(button(page, 'Опубликовать')).toHaveCount(0);
  await button(page, 'Закрыть историю').click();
  await expect(button(page, 'История ревизий')).toBeFocused();
  state = await server.get('/' + id);
  expect(state.current.number).toBe(2);
  expect(state.draft).toBeNull();
  await button(page, 'К трансиверам').click();
  await page.getByRole('searchbox', { name: 'Поиск трансиверов' }).fill(name);
  await expect(page.getByRole('table')).toContainText('Опубликован');
  await expect(page.getByRole('table')).toContainText('SFP28 fixture');
  await page.screenshot({ path: info.outputPath('library.png') });
});

test('AC-10 · revision conflict preserves both inputs and needs an explicit resolution', async ({ page }, info) => {
  const { id, server } = await fixture(page, true);
  const notes = page.getByLabel('Техническое примечание', { exact: true });
  await notes.fill('Локальный ввод');
  await page.getByLabel('Описание', { exact: true }).fill('Локальные метаданные');
  const { draft } = await server.get('/' + id);
  await server.mutate('save_draft', { id, draft_id: draft.id, expected_generation: draft.generation,
    data: { module_port_type_id: draft.construction.module_port_type_id, port_type_id: draft.construction.port_type_id,
      notes: 'Чужой сохранённый состав' } });
  const mutations: string[] = [];
  page.on('request', (request) => { if (request.url().endsWith(endpoint + '/operations')) mutations.push(request.postDataJSON().action); });
  await button(page, 'Опубликовать').click();
  await expect(page.getByText('Чужой сохранённый состав')).toBeVisible();
  expect(mutations).toEqual(['save_draft']);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(notes).toHaveValue('Локальный ввод');
  await button(page, 'Сохранить мой ввод для правки').click();
  await expect(page.getByText('Чужой сохранённый состав')).toHaveCount(0);
  expect(mutations).toEqual(['save_draft']);
  await button(page, 'Сохранить черновик').click();
  await expect(page.getByText('Черновик сохранён.', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Описание', { exact: true })).toHaveValue('Локальные метаданные');
  await page.getByRole('button', { name: /^Закрыть «R02-03B/ }).click();
  const close = page.getByRole('dialog', { name: 'Закрыть вкладку с несохранённым вводом?' });
  await expect(close.getByRole('button', { name: 'Отмена' })).toBeFocused();
  await page.screenshot({ path: info.outputPath('dirty-close.png') });
  await close.getByRole('button', { name: 'Закрыть вкладку' }).click();
  await expect(page).toHaveURL(library);
  expect((await server.get('/' + id)).draft.construction.notes).toBe('Локальный ввод');
});

test('AC-07/10 · lost save reply restores its receipt across reload without continuing publication', async ({ page }) => {
  const { id, server } = await fixture(page, true);
  let intent = '';
  const commands: string[] = [];
  await page.route('**' + endpoint + '/operations', async (route) => {
    const data = route.request().postDataJSON();
    commands.push(data.action);
    if (data.action !== 'save_draft') { await route.continue(); return; }
    intent = data.operation_id;
    expect((await route.fetch()).ok()).toBeTruthy();
    await route.abort('failed');
  });
  await page.getByLabel('Техническое примечание', { exact: true }).fill('Восстановленный исход');
  await button(page, 'Опубликовать').click();
  await expect(page.getByText(/Исход пока неизвестен/)).toBeVisible();
  expect(commands).toEqual(['save_draft']);
  const receipt = page.waitForRequest((request) => request.url().endsWith('/operations/' + intent));
  page.once('dialog', (dialog) => void dialog.accept());
  await page.reload();
  expect((await receipt).method()).toBe('GET');
  await expect(page.getByText('Черновик сохранён.', { exact: true })).toBeVisible();
  expect(commands).toEqual(['save_draft']);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect((await server.get('/' + id)).current).toBeNull();
  await expect(page.getByLabel('Техническое примечание', { exact: true })).toHaveValue('Восстановленный исход');
});

test('AC-08/10 · applied publication survives a failed refresh and retries only the read', async ({ page }) => {
  const { id } = await fixture(page, true);
  const commands: string[] = [];
  let fail = false;
  await page.route('**' + endpoint + '/' + id, async (route) => {
    if (fail) { fail = false; await route.fulfill({ status: 503, json: { code: 'unavailable' } }); }
    else await route.continue();
  });
  await page.route('**' + endpoint + '/operations', async (route) => {
    const action = route.request().postDataJSON().action;
    commands.push(action);
    if (action === 'publish') {
      const response = await route.fetch();
      expect(response.ok()).toBeTruthy();
      fail = true;
      await route.fulfill({ response });
    } else await route.continue();
  });
  await button(page, 'Опубликовать').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Опубликовать' }).click();
  await expect(page.getByText('Ревизия опубликована.', { exact: true })).toBeVisible();
  await expect(page.getByRole('alert')).toContainText('Не удалось прочитать актуальные данные.');
  await button(page, 'Обновить').click();
  await expect(page.getByRole('heading', { name: 'Актуальная ревизия №1' })).toBeVisible();
  expect(commands).toEqual(['check_draft', 'publish']);
});

test('AC-07 · a changed generation after the check cannot reach confirmation', async ({ page }) => {
  const { id, server } = await fixture(page, true);
  const commands: string[] = [];
  await page.route('**' + endpoint + '/operations', async (route) => {
    const action = route.request().postDataJSON().action;
    commands.push(action);
    if (action !== 'check_draft') { await route.continue(); return; }
    const response = await route.fetch();
    expect((await response.json()).status).toBe('applied');
    const { draft } = await server.get('/' + id);
    await server.mutate('save_draft', { id, draft_id: draft.id, expected_generation: draft.generation,
      data: { module_port_type_id: draft.construction.module_port_type_id, port_type_id: draft.construction.port_type_id,
        notes: 'Следующее поколение' } });
    await route.fulfill({ response });
  });
  await button(page, 'Опубликовать').click();
  await expect(page.getByText('Проверенный состав изменился. Проверьте его заново.')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(commands).toEqual(['check_draft']);
  expect((await server.get('/' + id)).current).toBeNull();
});

test('AC-11 · write and full revocation stop the chain and close protected tabs', async ({ page }) => {
  const { name } = await fixture(page, true);
  let role: 'administrator' | 'auditor' | null = 'administrator';
  await page.route('**/api/auth/library/authority', (route) => route.fulfill({
    body: JSON.stringify(role), contentType: 'application/json',
  }));
  const commands: string[] = [];
  await page.route('**' + endpoint + '/operations', async (route) => {
    const action = route.request().postDataJSON().action;
    commands.push(action);
    if (action === 'check_draft') {
      role = 'auditor';
      await route.fulfill({ status: 403, json: { code: 'library_access_denied' } });
    } else await route.continue();
  });
  await page.getByLabel('Техническое примечание', { exact: true }).fill('Сохранено до отзыва');
  await button(page, 'Опубликовать').click();
  await expect(page.getByText('У вас есть доступ только для чтения.', { exact: false })).toBeVisible();
  expect(commands).toEqual(['save_draft', 'check_draft']);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(button(page, 'Опубликовать')).toHaveCount(0);
  await expect(page.getByText('Сохранено до отзыва')).toBeVisible();
  role = null;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByRole('tab', { name: new RegExp(name) })).toHaveCount(0);
  await expect(page.getByRole('tab', { name: 'Трансиверы' })).toHaveCount(0);
  await expect(page.getByText('Сохранено до отзыва')).toHaveCount(0);
  await expect(button(page, 'Библиотеки')).toHaveCount(0);
});

test('AC-02/12 · table retains controls during search and uses server filter options', async ({ page }) => {
  const { name } = await fixture(page, true);
  await button(page, 'К трансиверам').click();
  const search = page.getByRole('searchbox', { name: 'Поиск трансиверов' });
  await search.fill(name);
  const table = page.getByRole('table');
  await expect(table).toContainText(name);
  await page.getByRole('button', { name: /^Среда · Фильтр по значениям/ }).click();
  const popup = page.getByRole('dialog', { name: 'Среда', exact: true });
  await expect(popup.getByRole('checkbox', { name: 'Медь' })).toBeVisible();
  await expect(popup.getByRole('checkbox', { name: 'Оптика' })).toHaveCount(0);
  await popup.getByRole('checkbox', { name: 'Выбрать все значения' }).uncheck();
  await popup.getByRole('checkbox', { name: 'Медь' }).check();
  await popup.getByRole('button', { name: 'По убыванию' }).click();
  const query = page.waitForRequest((request) => request.url().endsWith(endpoint + '/query') &&
    request.postDataJSON().direction === 'desc');
  await popup.getByRole('button', { name: 'Применить' }).click();
  expect((await query).postDataJSON().filters.medium).toEqual({ mode: 'include', values: ['COPPER'] });
  await expect(table.getByRole('columnheader').filter({ hasText: 'Среда' })).toHaveAttribute('aria-sort', 'descending');

  let release!: () => void;
  const delay = new Promise<void>((done) => { release = done; });
  await page.route('**' + endpoint + '/query', async (route) => {
    await delay;
    await route.continue();
  });
  try {
    await search.fill(name + ' absent');
    await expect(search).toBeFocused();
    await expect(table).toContainText(name);
    await expect(table.getByRole('columnheader')).toHaveCount(11);
  } finally { release(); }
  await expect(page.getByText('Нет записей, соответствующих поиску и фильтрам.')).toBeVisible();
  await expect(table.getByRole('columnheader')).toHaveCount(11);
  await search.fill(name);
  const row = table.getByRole('button', { name: new RegExp('^' + name) });
  await row.click();
  await page.goBack();
  await expect(search).toHaveValue(name);
  await expect(row).toBeFocused();
  await page.reload();
  await expect(search).toHaveValue(name);
  await expect(row).toBeVisible();
});

test('AC-11 · replacement session keeps authorized reads and isolates unsaved input', async ({ page, request, baseURL }) => {
  const { name } = await fixture(page, true);
  const notes = page.getByLabel('Техническое примечание', { exact: true });
  await notes.fill('Only in the previous session');
  const before = (await (await page.request.get('/api/auth/protected')).json()).settings_context;
  const response = await request.post('/api/auth/login', {
    headers: { origin: baseURL!, 'X-NetMap-CSRF': '1' },
    data: { login: process.env.NETMAP_R0203B_TEST_LOGIN, password: process.env.NETMAP_R0203B_TEST_PASSWORD },
  });
  expect((await response.json()).state).toBe('authenticated');
  await page.context().addCookies((await request.storageState()).cookies);
  const after = (await (await page.request.get('/api/auth/protected')).json()).settings_context;
  expect(after).not.toBe(before);
  await page.evaluate(() => {
    const channel = new BroadcastChannel('netmap.auth');
    channel.postMessage(null);
    channel.close();
  });
  await expect(page.getByRole('heading', { name, exact: true }).last()).toBeVisible();
  await expect(notes).toHaveValue('');
});

test('REV-01 · readable labels preserve exact saved references', async ({ page }, info) => {
  const { server, id, name } = await fixture(page);
  const { items: mounts } = await server.get('/selectors/module-port-types?q=SFP');
  const mount = mounts.find((item: { name: string }) => item.name === 'SFP');
  const { items: ports } = await server.get('/selectors/port-types?q=RJ45');
  const port = ports.find((item: { name: string }) => item.name === 'RJ45');
  await button(page, 'Выбрать тип места').click();
  await page.getByRole('combobox', { name: 'Поиск типов места' }).fill('SFP');
  await page.getByRole('option', { name: 'SFP', exact: true }).click();
  await button(page, 'Выбрать физическое окончание').click();
  await page.getByRole('combobox', { name: 'Поиск физических окончаний' }).fill('RJ45');
  await expect(page.getByRole('option', { name: 'RJ45 · Медь · Каналы 1', exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath('selector-ru.png') });
  await page.getByRole('option', { name: 'RJ45 · Медь · Каналы 1', exact: true }).click();
  await expect(page.getByText('RJ45', { exact: true })).toHaveAttribute('title', port.id);
  await button(page, 'Опубликовать').click();
  const confirm = page.getByRole('dialog', { name: 'Подтверждение публикации' });
  await expect(confirm.getByText('SFP', { exact: true })).toHaveAttribute('title', mount.id);
  await expect(confirm.getByText('RJ45', { exact: true })).toHaveAttribute('title', port.id);
  await confirm.getByRole('button', { name: 'Опубликовать' }).click();
  await expect(page.getByText('RJ45', { exact: true })).toHaveAttribute('title', port.id);
  const record = await server.get('/' + id);
  expect(record.current.construction.module_port_type_id).toBe(mount.id);
  expect(record.current.construction.port_type_id).toBe(port.id);
  await button(page, 'История ревизий').click();
  await button(page, 'Актуальная ревизия №1').click();
  await expect(page.getByText('RJ45', { exact: true })).toHaveAttribute('title', port.id);
  const tab = page.getByRole('tab', { name, exact: true });
  await expect(tab).toHaveAttribute('title', name + ' (' + id + ')');
  await button(page, 'Окна').click();
  await expect(button(page, name)).toHaveAttribute('title', name + ' (' + id + ')');
  await page.keyboard.press('Escape');
  await button(page, 'К трансиверам').click();
  await page.getByRole('searchbox', { name: 'Поиск трансиверов' }).fill(name);
  const row = page.getByRole('row').filter({ hasText: name });
  await expect(row.getByRole('button', { name, exact: true })).toBeVisible();
  await expect(row).not.toContainText(id.slice(0, 8));
  await page.getByRole('button', { name: /^Физическое окончание · Фильтр/ }).click();
  const filter = page.getByRole('dialog', { name: 'Физическое окончание' });
  await expect(filter.getByRole('checkbox', { name: 'RJ45 · Медь · Каналы 1', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  const duplicate = await server.mutate('create', { data: { name, model: record.model } });
  await page.reload();
  const label = name + ' · ' + record.model + ' · ' + duplicate.id.slice(0, 8);
  const exact = page.getByRole('button', { name: label, exact: true });
  await expect(exact).toBeVisible();
  await exact.click();
  await expect(page).toHaveURL(library + '/' + duplicate.id);
  await expect(page.getByRole('tab', { name: label, exact: true })).toBeVisible();
});

test('AC-12 · English, dark theme and constrained viewport', async ({ page }, info) => {
  const { name, server, id } = await fixture(page, true);
  await button(page, 'Настройки').click();
  const theme = page.locator('[id="setting-ui.theme"]');
  const locale = page.locator('[id="setting-ui.locale"]');
  try {
    await theme.selectOption('dark');
    await locale.selectOption('en');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(button(page, 'Libraries')).toBeVisible();
    await page.getByRole('tab', { name: new RegExp(name) }).click();
    await expect(page.getByRole('heading', { name: 'Editing draft' })).toBeVisible();
    await expect(page.getByLabel('Technical note')).toBeVisible();
    await button(page, 'Choose a physical termination').click();
    await page.getByRole('combobox', { name: 'Search physical terminations' }).fill('RJ45');
    await expect(page.getByRole('option', { name: 'RJ45 · Copper · Channels 1', exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    const width = await page.evaluate(() => ({
      content: document.documentElement.scrollWidth, viewport: document.documentElement.clientWidth,
    }));
    expect(width.content).toBeLessThanOrEqual(width.viewport);
    await page.screenshot({ path: info.outputPath('editor-en-dark.png') });
    await button(page, 'Archive template').click();
    const archive = page.getByRole('dialog', { name: 'Archive template' });
    await expect(archive.getByRole('button', { name: 'Cancel' })).toBeFocused();
    expect(await archive.evaluate((element) => element.scrollWidth)).toBeLessThanOrEqual(width.viewport);
    await page.screenshot({ path: info.outputPath('archive-en-dark.png') });
    await page.keyboard.press('Escape');
    await expect(button(page, 'Archive template')).toBeFocused();
    await button(page, 'Cancel').click();
    const cancel = page.getByRole('dialog', { name: 'Cancel editing?' });
    await expect(cancel.getByRole('button', { name: 'Continue editing' })).toBeFocused();
    await expect(cancel.getByRole('button', { name: 'Keep draft' })).toBeVisible();
    await expect(cancel.getByRole('button', { name: 'Delete template' })).toBeVisible();
    expect(await cancel.evaluate((element) => element.scrollWidth)).toBeLessThanOrEqual(width.viewport);
    await page.screenshot({ path: info.outputPath('cancel-first-en-dark.png') });
    await page.keyboard.press('Escape');
    await expect(button(page, 'Cancel')).toBeFocused();
    const row = await server.get('/' + id);
    const target = { id, draft_id: row.draft.id, expected_generation: row.draft.generation,
      expected_lifecycle_revision: row.lifecycle_revision };
    const checked = await server.mutate('check_draft', target);
    await server.mutate('publish', { ...target, check_id: checked.check_id });
    await page.reload();
    await button(page, 'Revision history').click();
    await expect(button(page, 'Current revision №1').locator('.transceiver-current-title')).toBeVisible();
    await page.screenshot({ path: info.outputPath('current-history-en-dark.png') });
    await button(page, 'Dependencies').click();
    const dependencies = page.getByRole('dialog', { name: 'Dependencies' });
    await expect(dependencies.getByRole('heading', { name: 'Current revision №1' })).toBeVisible();
    await expect(dependencies.getByRole('link', { name: 'RJ45' })).toBeVisible();
    expect(await dependencies.evaluate((element) => element.scrollWidth)).toBeLessThanOrEqual(width.viewport);
    await page.screenshot({ path: info.outputPath('dependencies-en-dark.png') });
    await page.keyboard.press('Escape');
    await expect(button(page, 'Dependencies')).toBeFocused();
  } finally {
    await page.getByRole('button', { name: /^(Settings|Настройки)$/ }).click();
    await locale.selectOption('ru');
    await theme.selectOption('system');
    await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'system');
    await expect(page.getByText(/Сохраняем личные настройки|Saving personal settings/)).toHaveCount(0);
  }
});

async function publishFixture(page: Page, portName?: string) {
  const { server, id, name } = await fixture(page, true, portName);
  const row = await server.get('/' + id);
  const target = { id, draft_id: row.draft.id, expected_generation: row.draft.generation,
    expected_lifecycle_revision: row.lifecycle_revision };
  const checked = await server.mutate('check_draft', target);
  const published = await server.mutate('publish', { ...target, check_id: checked.check_id });
  await page.reload();
  await expect(button(page, 'Изменить')).toBeEnabled();
  return { server, id, name, revision: published.revision.id as string };
}

test('C AC-01–04 · cancel preserves the shared draft expressly and rejects a stale discard', async ({ page }, info) => {
  const { server, id, revision } = await publishFixture(page);
  const input = page.getByLabel('Техническое примечание');
  const description = page.getByLabel('Описание');
  const cancel = button(page, 'Отмена');
  const dialog = page.getByRole('dialog');
  await button(page, 'Изменить').click();
  await input.fill('Stored construction');
  await button(page, 'Сохранить черновик').click();
  await expect(page.getByText('Черновик сохранён.')).toBeVisible();
  const stored = (await server.get('/' + id)).draft;
  await expect(cancel).toBeEnabled();
  await input.fill('Local construction');
  await description.fill('Independent metadata');
  await cancel.click();
  await expect(dialog.getByRole('button', { name: 'Продолжить редактирование' })).toBeFocused();
  await page.screenshot({ path: info.outputPath('cancel-shared-draft.png') });
  await page.keyboard.press('Escape');
  await expect(cancel).toBeFocused();
  await expect(input).toHaveValue('Local construction');
  await cancel.click();
  await dialog.getByRole('button', { name: 'Оставить черновик' }).click();
  await expect(page).toHaveURL(new RegExp(library + '/' + id + '$'));
  await expect(page.getByRole('heading', { name: 'Актуальная ревизия №1' })).toBeVisible();
  await expect(description).toHaveValue('Independent metadata');
  expect((await server.get('/' + id)).draft).toEqual(stored);

  await button(page, 'Изменить').click();
  await expect(input).toHaveValue('Stored construction');
  await input.fill('My retained input');
  await cancel.click();
  await server.mutate('save_draft', { id, draft_id: stored.id, expected_generation: stored.generation,
    data: { ...stored.construction, endpoint: undefined, notes: 'Concurrent construction' } });
  await dialog.getByRole('button', { name: 'Удалить черновик' }).click();
  await expect(page.getByText('Актуальные данные сервера', { exact: true })).toBeVisible();
  await expect(input).toHaveValue('My retained input');
  await page.getByRole('button', { name: 'Принять данные сервера', exact: true }).click();
  await expect(input).toHaveValue('Concurrent construction');
  await cancel.click();
  await dialog.getByRole('button', { name: 'Удалить черновик' }).click();
  await expect(page.getByText('Общий черновик удалён.')).toBeVisible();
  await expect(description).toHaveValue('Independent metadata');
  expect(await server.get('/' + id)).toMatchObject({ draft: null, current_revision_id: revision });

  const first = await fixture(page);
  await input.fill('First unsaved construction');
  await cancel.click();
  await expect(dialog.getByRole('button', { name: 'Удалить черновик' })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Оставить черновик' }).click();
  await expect(page).toHaveURL(new RegExp(library + '$'));
  expect((await first.server.get('/' + first.id)).draft.construction.notes).toBeNull();
});

test('C AC-05/11–13 · archived references navigate to the exact definition and construction', async ({ page }, info) => {
  const portName = 'R02-03C port ' + randomUUID();
  const { server, id, name, revision } = await publishFixture(page, portName);
  await button(page, 'Изменить').click();
  await expect(page.getByRole('heading', { name: 'Редактирование черновика' })).toBeVisible();
  const row = await server.get('/' + id);
  const port = row.current.construction.port_type_id;
  await button(page, 'Архивировать шаблон').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Архивировать', exact: true }).click();
  await expect(page.getByText('Шаблон архивирован.')).toBeVisible();
  await expect(button(page, 'Изменить')).toHaveCount(0);
  await button(page, 'Зависимости').click();
  const dependencies = page.getByRole('dialog', { name: 'Зависимости' });
  const current = dependencies.getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'Актуальная ревизия №1' }) });
  await expect(current.locator('.transceiver-current-title')).toHaveText('Актуальная ревизия №1');
  await expect(current.locator('dt')).toHaveText(['Тип места', 'Физическое окончание', 'Среда', 'Каналы']);
  await expect(current.locator('dd')).toHaveText(['SFP', portName, 'Медь', '1']);
  await expect(dependencies.getByRole('heading', { name: 'Черновик' })).toBeVisible();
  const close = dependencies.getByRole('button', { name: 'Закрыть', exact: true });
  await expect(close).toBeFocused();
  await expect(close.locator('..')).toHaveCSS('justify-content', 'flex-end');
  await page.screenshot({ path: info.outputPath('archived-dependencies.png') });
  const portLink = current.getByRole('link', { name: portName, exact: true });
  await expect(portLink).toHaveAttribute('href', '/catalogs/port-types?id=' + port);
  await page.keyboard.press('Shift+Tab');
  await expect(portLink).toBeFocused();
  await expect(portLink).toHaveCSS('outline-style', 'solid');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp('/port-types\\?id=' + port + '$'));
  const properties = page.getByRole('dialog');
  await expect(properties.getByRole('textbox', { name: 'UUID' })).toHaveValue(port);
  await properties.getByRole('button', { name: 'Где используется' }).click();
  const usage = properties.getByRole('button', { name: new RegExp(name + '.*Актуальная ревизия №1.*В архиве') });
  await expect(usage.locator('.transceiver-current-title')).toHaveText('Актуальная ревизия №1');
  await usage.click();
  await expect(page).toHaveURL(new RegExp(library + '/' + id + '\\?revision=' + revision + '$'));
  await expect(page.getByRole('heading', { name: 'Актуальная ревизия №1' })).toBeVisible();
  await button(page, 'Закрыть историю').click();
  await button(page, 'Разархивировать шаблон').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Разархивировать', exact: true }).click();
  await expect(page.getByText('Шаблон разархивирован.')).toBeVisible();
  expect(await server.get('/' + id)).toMatchObject({ active: true, draft: row.draft, current_revision_id: revision });
});

test('C AC-07/10 · a lost deletion reply is resolved after reload and closes the target tab', async ({ page }) => {
  const { id, name, revision } = await publishFixture(page);
  let submissions = 0;
  await page.route('**/transceiver-templates/operations', async (route) => {
    if (route.request().postDataJSON().action !== 'delete') { await route.continue(); return; }
    submissions++;
    const result = await route.fetch();
    expect(await result.json()).toMatchObject({ status: 'applied', id });
    await route.abort();
  });
  await button(page, 'К трансиверам').click();
  await page.getByRole('searchbox', { name: 'Поиск трансиверов' }).fill(name);
  await button(page, 'Удалить шаблон · ' + name).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Удалить', exact: true }).click();
  await expect(page.getByText(/исход.*неизвестен/i)).toBeVisible();
  await page.reload();
  await expect(page).toHaveURL(new RegExp(library + '$'));
  await expect(page.getByText('Шаблон удалён.')).toBeVisible();
  await expect(page.getByRole('tab', { name, exact: true })).toHaveCount(0);
  await expect(page.getByRole('table')).not.toContainText(name);
  expect(submissions).toBe(1);
  const auth = await page.request.get('/api/auth/protected');
  const { settings_context: context } = await auth.json();
  const missing = await page.request.get(endpoint + '/' + id + '/revisions/' + revision,
    { headers: { 'X-NetMap-Settings-Context': context } });
  expect(missing.status()).toBe(404);
});

test('Corrective REV-02 · first draft deletes in place and restores library focus', async ({ page }) => {
  const { server, id, name } = await fixture(page);
  await button(page, 'Настройки').click();
  const other = page.getByRole('tab', { name: 'Настройки', exact: true });
  await expect(other).toBeVisible();
  await page.getByRole('tab', { name, exact: true }).click();
  await expect(page).toHaveURL(library + '/' + id);
  const source = await server.get('/' + id);
  const input = page.getByLabel('Техническое примечание');
  await expect(input).toBeEditable();
  await input.fill('Unsaved construction');
  await expect(input).toHaveValue('Unsaved construction');
  await button(page, 'Отмена').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button', { name: 'Продолжить редактирование' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(button(page, 'Отмена')).toBeFocused();
  await expect(input).toHaveValue('Unsaved construction');
  await button(page, 'Отмена').click();
  const commands: unknown[] = [];
  await page.route('**/transceiver-templates/operations', async (route) => {
    expect(page.url()).toContain(library + '/' + id);
    commands.push(route.request().postDataJSON());
    await route.continue();
  });
  await dialog.getByRole('button', { name: 'Удалить шаблон' }).click();
  await expect(page).toHaveURL(library);
  await expect(page.getByText('Шаблон удалён.')).toBeVisible();
  await expect(page.getByRole('searchbox', { name: 'Поиск трансиверов' })).toBeFocused();
  await expect(page.getByRole('tab', { name, exact: true })).toHaveCount(0);
  await expect(other).toBeVisible();
  expect(commands).toEqual([expect.objectContaining({
    action: 'delete', id, confirmed: true, expected_current_revision: null,
    expected_lifecycle_revision: source.lifecycle_revision, expected_metadata_revision: source.metadata_revision,
    expected_draft: { id: source.draft.id, generation: source.draft.generation },
  })]);
});

for (const change of ['draft', 'publication'] as const) {
  test('Corrective REV-02 · first draft rejects concurrent ' + change, async ({ page }) => {
    const { server, id } = await fixture(page, true);
    const source = await server.get('/' + id);
    const target = { id, draft_id: source.draft.id, expected_generation: source.draft.generation,
      expected_lifecycle_revision: source.lifecycle_revision };
    const input = page.getByLabel('Техническое примечание');
    await input.fill('Local input');
    await button(page, 'Отмена').click();
    if (change === 'draft') {
      await server.mutate('save_draft', { ...target,
        data: { ...source.draft.construction, endpoint: undefined, notes: 'Concurrent input' } });
    } else {
      const checked = await server.mutate('check_draft', target);
      await server.mutate('publish', { ...target, check_id: checked.check_id });
    }
    await page.getByRole('dialog').getByRole('button', { name: 'Удалить шаблон' }).click();
    await expect(page.getByText(/Состояние шаблона изменилось/)).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(input).toHaveValue('Local input');
    await expect(page).toHaveURL(library + '/' + id);
    const current = await server.get('/' + id);
    if (change === 'draft') expect(current.draft.generation).toBe(source.draft.generation + 1);
    else expect(current.current_revision_id).toBeTruthy();
  });
}

test('Corrective REV-02 · operator keeps the first shared draft', async ({ page }) => {
  await page.route('**/api/auth/library/authority', (route) => route.fulfill({ json: 'operator' }));
  const { server, id } = await fixture(page);
  await button(page, 'Отмена').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('button')).toHaveCount(2);
  await dialog.getByRole('button', { name: 'Оставить черновик' }).click();
  await expect(page).toHaveURL(library);
  expect((await server.get('/' + id)).draft).toBeTruthy();
});
