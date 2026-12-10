import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import type { PortType } from '../src/library-api';

const catalog = '/catalogs/port-types';
const api = '**/api/auth/library';
const rowsPath = api + '/port-types/query';
const optionsPath = api + '/port-types/options';
const port: PortType = {
  id: '39b3d2c3-b15b-4eaf-85cf-69e5e67e53d3', revision: randomUUID(),
  name: 'Corrective PortType', medium: 'FIBER', members: ['A', 'B'], cardinality: 2,
  color: '#426E99', description: null, active: true,
};
const assignedGroup = { group_id: randomUUID(), name: 'Corrective assigned group', role: 'operator',
  revision: randomUUID(), protected: false };
const lateGroup = { group_id: randomUUID(), name: 'Corrective late group', role: null, revision: null, protected: false };
const denied = { status: 403, json: { code: 'library_access_denied' } };
const unavailable = { status: 503, json: { code: 'unavailable' } };
const properties = 'Свойства типа окончания · ' + port.name;

function portPage(items: PortType[], total = items.length, page = 1, size = 25, duplicate_names: string[] = []) {
  return { items, total, page, size, page_sizes: [25, 50, 100], has_any: true, duplicate_names };
}

function deferred() {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => { release = resolve; });
  return { wait, release };
}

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
  await page.route(rowsPath, (route) => route.fulfill({ json: portPage([port]) }));
  await page.route(api + '/port-types/' + port.id, (route) => route.fulfill({ json: port }));
});

for (const surface of ['assignments table', 'group picker'] as const) {
  test('REV-01 clears denied ' + surface + ' while authority is unavailable', async ({ page }) => {
    const staleAuthority = deferred();
    const staleGroup = deferred();
    const staleAuthorityFinished = deferred();
    const staleGroupFinished = deferred();
    let staleAuthorityStarted = false, staleGroupStarted = false, failAuthority = false;
    let authorityReads = 0;
    await page.route(api + '/authority', async (route) => {
      authorityReads++;
      if (failAuthority) return route.fulfill(unavailable);
      if (authorityReads === 2) {
        staleAuthorityStarted = true;
        await staleAuthority.wait;
        await route.fulfill({ json: 'administrator' }).catch(() => {});
        staleAuthorityFinished.release();
        return;
      }
      await route.fulfill({ json: 'administrator' }).catch(() => {});
    });
    await page.route(api + '/groups?*', async (route) => {
      const query = new URL(route.request().url()).searchParams;
      if (query.get('q') === 'forbidden') {
        failAuthority = true;
        return route.fulfill(denied);
      }
      if (query.get('q') === 'late') {
        staleGroupStarted = true;
        await staleGroup.wait;
      }
      const items = query.get('state') === 'assigned' ? [assignedGroup] : [lateGroup];
      await route.fulfill({ json: { items, next_cursor: null } }).catch(() => {});
      if (query.get('q') === 'late') staleGroupFinished.release();
    });
    try {
      await page.goto(catalog);
      await page.getByRole('button', { name: 'Доступ к библиотеке', exact: true }).click();
      await expect(page.getByText(assignedGroup.name)).toBeVisible();
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      await expect.poll(() => staleAuthorityStarted).toBe(true);

      let field = page.getByRole('searchbox', { name: 'Поиск группы', exact: true });
      if (surface === 'group picker') {
        await page.getByRole('button', { name: 'Назначить права' }).click();
        field = page.getByRole('dialog').getByRole('combobox').first();
        await field.fill('late');
        await expect.poll(() => staleGroupStarted).toBe(true);
      }
      await field.fill('forbidden');
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(page.getByText(assignedGroup.name)).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Доступ к библиотеке', exact: true })).toHaveCount(0);
      await expect(page.getByRole('button', { name: properties, exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Удалить · ' + port.name, exact: true })).toHaveCount(0);
      await expect.poll(() => authorityReads).toBeGreaterThanOrEqual(3);
      staleGroup.release();
      staleAuthority.release();
      await staleAuthorityFinished.wait;
      if (surface === 'group picker') await staleGroupFinished.wait;
      await expect(page.getByText(lateGroup.name)).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Доступ к библиотеке', exact: true })).toHaveCount(0);
      await page.getByRole('button', { name: properties, exact: true }).click();
      await expect(page.getByRole('dialog').getByLabel('UUID')).toHaveValue(port.id);
      await expect(page).toHaveURL(new RegExp(port.id + '$'));
    } finally {
      staleGroup.release();
      staleAuthority.release();
    }
  });
}

test('REV-03 distinguishes unavailable authority, retry and confirmed denial', async ({ page }, info) => {
  const releaseFirst = deferred();
  let requests = 0, allow = false;
  await page.route(api + '/authority', async (route) => {
    if (++requests === 1) await releaseFirst.wait;
    await route.fulfill(allow ? { json: 'auditor' } : unavailable);
  });
  await page.goto(catalog + '?id=' + port.id);
  try {
    await expect(page.getByRole('status', { name: '' }).filter({ hasText: 'Проверяем доступ к справочнику' })).toBeVisible();
  } finally { releaseFirst.release(); }
  const alert = page.getByRole('alert').filter({ hasText: 'Не удалось проверить доступ к справочнику' });
  await expect(alert).toBeVisible();
  if (info.project.name === 'desktop') {
    await page.screenshot({ path: info.outputPath('authority-unavailable.png') });
  }
  const generation = await page.evaluate(() => performance.timeOrigin);
  const retry = page.getByRole('button', { name: 'Повторить проверку доступа' });
  await retry.click();
  await expect(alert).toBeVisible();
  await expect.poll(() => requests).toBeGreaterThanOrEqual(2);
  allow = true;
  await retry.click();
  await expect(page.getByRole('dialog').getByLabel('UUID')).toHaveValue(port.id);
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(generation);
  await page.route(api + '/authority', (route) => route.fulfill({ body: 'null', contentType: 'application/json' }));
  await page.reload();
  await expect(page.getByText('У вас нет права читать справочник.')).toBeVisible();
  await expect(retry).toHaveCount(0);
  await expect(page.getByRole('button', { name: properties, exact: true })).toHaveCount(0);
  expect(new URL(page.url()).search).toBe('');
});

test('REV-02 describes lifecycle effects and focuses Cancel for the exact target', async ({ page }, info) => {
  await page.route(api + '/authority', (route) => route.fulfill({ json: 'administrator' }));
  const cases = [
    { active: true, ru: 'Архивировать', en: 'Archive', ruText: 'исторические ссылки сохранятся', enText: 'historical references will remain' },
    { active: false, ru: 'Разархивировать', en: 'Restore', ruText: 'снова будет доступен', enText: 'available for new selections again' },
    { active: true, ru: 'Удалить', en: 'Delete', ruText: 'без возможности восстановления', enText: 'cannot be restored' },
  ];
  try {
    for (const locale of ['ru', 'en'] as const) {
      if (locale === 'en') {
        await page.getByRole('button', { name: 'Настройки', exact: true }).click();
        await page.locator('[id="setting-ui.locale"]').selectOption('en');
        await expect(page.locator('html')).toHaveAttribute('lang', 'en');
      }
      for (const entry of cases) {
        await page.route(rowsPath, (route) => route.fulfill({
          json: portPage([{ ...port, active: entry.active }]),
        }));
        await page.goto(catalog);
        const trigger = page.getByRole('button', { name: entry[locale] + ' · ' + port.name, exact: true });
        await expect(trigger).toBeEnabled();
        await trigger.press('Enter');
        const confirmation = page.getByRole('dialog', { name: entry[locale] });
        await expect(confirmation).toHaveAccessibleDescription(new RegExp(port.name + '.*' + port.id + '.*' + entry[locale + 'Text']));
        await expect(confirmation.getByRole('button', { name: locale === 'ru' ? 'Отмена' : 'Cancel' })).toBeFocused();
        if (info.project.name === 'desktop' && locale === 'en' && entry.active && entry.en === 'Delete') {
          await page.screenshot({ path: info.outputPath('delete-confirmation.png') });
        }
        await page.keyboard.press('Escape');
        await expect(confirmation).toHaveCount(0);
        await expect(trigger).toBeFocused();
      }
    }
  } finally {
    await page.getByRole('button', { name: /^(Settings|Настройки)$/ }).click();
    await page.locator('[id="setting-ui.locale"]').selectOption('ru');
    await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
  }
});

const longMembers = Array.from({ length: 72 }, (_, index) => 'MPO channel ' + (index + 1));
const longPort = { ...port, members: longMembers, cardinality: longMembers.length, description: 'Indexed optical channels in mating order.' };
const sameName = { ...port, id: '76fac310-cd2e-40dc-8cc6-d8cafc6a9c24', revision: randomUUID(), active: false };

for (const locale of ['ru', 'en'] as const) {
  const ru = locale === 'ru';
  test('REV-08/09 compact rows and exact auditor properties · ' + locale, async ({ page, context, baseURL }, info) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.route(api + '/authority', (route) => route.fulfill({ json: 'auditor' }));
    await page.route(api + '/port-types/' + port.id, (route) => route.fulfill({ json: longPort }));
    await page.route(api + '/port-types/' + sameName.id, (route) => route.fulfill({ json: sameName }));
    await page.route(rowsPath, (route) => {
      const { page, size } = route.request().postDataJSON();
      return route.fulfill({ json: portPage(page === 2 ? [sameName] : [longPort, sameName],
        60, page, size ?? 25, [port.name]) });
    });
    await page.route(optionsPath, (route) => route.fulfill({
      json: { values: [route.request().postDataJSON().column === 'state' ? 'active' : port.name], next_cursor: null },
    }));
    const theme = ru ? 'light' : 'dark';
    const identity = await (await page.request.get('/api/auth/protected', { headers: { origin: baseURL! } })).json();
    const headers = { origin: baseURL!, 'X-NetMap-CSRF': '1', 'X-NetMap-Settings-Context': identity.settings_context };
    const settingsPath = '/api/auth/settings';
    let { revision } = await (await page.request.get(settingsPath, { headers })).json();
    for (const [id, value] of [['ui.theme', theme], ['ui.locale', locale]]) {
      const saved = await page.request.post(settingsPath, { headers, data: { operation: 'set', id, value, revision } });
      expect(saved.ok()).toBe(true);
      ({ revision } = await saved.json());
    }
    try {
      await page.goto(catalog);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await expect(page.locator('html')).toHaveAttribute('lang', locale);
      const first = page.locator(`[data-port-id="${port.id}"]`);
      const second = page.locator(`[data-port-id="${sameName.id}"]`);
      const props = ru ? 'Свойства типа окончания' : 'Termination type properties';
      const description = ru ? 'Описание' : 'Description';
      const name = (id: string) => props + ' · ' + port.name + ' · ' + id.slice(0, 8);
      const firstName = first.getByRole('button', { name: name(port.id), exact: true });
      const secondName = second.getByRole('button', { name: name(sameName.id), exact: true });
      const infoButton = first.getByRole('button', { name: new RegExp('^' + description + ' · ') });
      const dialog = page.getByRole('dialog', { name: props, exact: true });
      const close = dialog.getByRole('button', { name: ru ? 'Закрыть свойства' : 'Close properties' });
      const uuid = dialog.getByLabel('UUID', { exact: true });
      await expect(first.getByText('… (+69)', { exact: false })).toBeVisible();
      await expect(first.getByText(longMembers.at(-1)!)).toHaveCount(0);
      await expect(first.locator('.port-swatch')).toHaveCSS('background-color', 'rgb(66, 110, 153)');
      await expect(firstName).toHaveCSS('font-weight', '400');
      expect((await first.boundingBox())!.height).toBe((await second.boundingBox())!.height);
      expect((await first.boundingBox())!.height).toBeLessThan(33);
      await expect(page.locator('.port-type-table')).not.toContainText(port.id);
      await expect(page.locator('.catalog-row-actions')).toHaveCount(0);
      await expect(secondName).toBeVisible();
      await page.screenshot({ path: info.outputPath('catalog-' + locale + '.png') });

      await firstName.focus();
      await page.keyboard.press('Tab');
      await expect(infoButton).toBeFocused();
      await page.keyboard.press('Enter');
      const popup = page.getByRole('region', { name: new RegExp('^' + description + ' · ') });
      await expect(popup).toHaveText(longPort.description);
      await expect(popup).toBeFocused();
      const rect = (await popup.boundingBox())!;
      const anchor = (await infoButton.boundingBox())!;
      expect(rect.x).toBeGreaterThanOrEqual(0);
      expect(rect.x + rect.width).toBeLessThanOrEqual(page.viewportSize()!.width);
      expect(Math.min(Math.abs(rect.y - anchor.y - anchor.height), Math.abs(anchor.y - rect.y - rect.height))).toBeLessThan(12);
      await page.screenshot({ path: info.outputPath('description-' + locale + '.png') });
      await page.keyboard.press('Escape');
      await expect(popup).toBeHidden();
      await expect(infoButton).toBeFocused();

      await firstName.press('Enter');
      await expect(page).toHaveURL(catalog + '?id=' + port.id);
      await expect(close).toBeFocused();
      await expect(uuid).toHaveValue(port.id);
      await expect(dialog.getByRole('listitem')).toHaveText(longMembers);
      const members = dialog.getByRole('list', { name: ru ? 'Обозначения каналов' : 'Channel labels' });
      await members.press('End');
      await expect.poll(() => members.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
      await members.press('Home');
      await expect.poll(() => members.evaluate((element) => element.scrollTop)).toBe(0);
      await dialog.getByRole('button', { name: ru ? 'Копировать UUID' : 'Copy UUID' }).click();
      await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(port.id);
      await page.screenshot({ path: info.outputPath('properties-' + locale + '.png') });
      await page.keyboard.press('Escape');
      await expect(firstName).toBeFocused();
      await page.goBack();
      await expect(uuid).toHaveValue(port.id);
      await page.goForward();
      await expect(dialog).toHaveCount(0);

      const search = page.getByRole('searchbox');
      const sort = page.getByRole('columnheader').filter({ has: page.getByRole('button',
        { name: new RegExp(ru ? '^Название ·' : '^Name ·') }) });
      const state = page.getByRole('button', { name: new RegExp(ru ? '^Состояние ·' : '^State ·') });
      const size = page.getByRole('combobox', { name: ru ? 'Строк на странице' : 'Rows per page' });
      const apply = page.getByRole('button', { name: ru ? 'Применить' : 'Apply', exact: true });
      await search.fill('Corrective');
      await sort.getByRole('button').click();
      await expect(page.getByRole('dialog', { name: ru ? 'Название' : 'Name', exact: true })
        .getByRole('searchbox')).toBeFocused();
      await expect(page.getByRole('dialog').getByRole('checkbox', { name: port.name, exact: true })).toBeVisible();
      const bounds = (await page.getByRole('dialog').boundingBox())!;
      expect(bounds.x).toBeGreaterThanOrEqual(0);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(page.viewportSize()!.width);
      await page.screenshot({ path: info.outputPath('column-filter-' + locale + '.png') });
      await page.getByRole('button', { name: ru ? 'По убыванию' : 'Descending', exact: true }).click();
      await apply.click();
      await state.click();
      await page.getByRole('button', { name: ru ? 'Очистить фильтр' : 'Clear filter', exact: true }).click();
      await apply.click();
      await size.selectOption('50');
      await page.getByRole('button', { name: ru ? 'Далее' : 'Next', exact: true }).click();
      await expect(firstName).toHaveCount(0);
      await secondName.press('Enter');
      await expect(page).toHaveURL(catalog + '?id=' + sameName.id);
      await expect(uuid).toHaveValue(sameName.id);
      await page.goBack();
      await expect(secondName).toBeFocused();
      await page.goForward();
      await expect(uuid).toHaveValue(sameName.id);
      await page.reload();
      await expect(uuid).toHaveValue(sameName.id);
      await close.click();
      await expect(search).toHaveValue('Corrective');
      await expect(sort).toHaveAttribute('aria-sort', 'descending');
      await expect(state).toHaveAttribute('data-filtered', 'false');
      await expect(size).toHaveValue('50');
      await expect(page.getByRole('button', { name: ru ? 'Страница 2' : 'Page 2', exact: true })).toHaveAttribute('aria-current', 'page');
      await expect(firstName).toHaveCount(0);
      await expect(secondName).toBeFocused();
      await page.getByRole('button', { name: ru ? 'Настройки' : 'Settings', exact: true }).click();
      await expect(page).toHaveURL('/settings');
      await page.getByRole('tab', { name: ru ? 'Типы окончаний' : 'Termination types', exact: true }).click();
      await expect(search).toHaveValue('Corrective');
      await expect(sort).toHaveAttribute('aria-sort', 'descending');
      await expect(size).toHaveValue('50');
      await expect(secondName).toBeVisible();
      await expect(firstName).toHaveCount(0);

      await page.route(rowsPath, (route) => route.fulfill({ json: portPage([sameName]) }));
      await page.goto(catalog + '?id=' + port.id);
      await expect(uuid).toHaveValue(port.id);
      await close.click();
      await expect(search).toBeFocused();

      const lateDetail = deferred();
      const started = deferred();
      const finished = deferred();
      await page.route(api + '/port-types/' + port.id, async (route) => {
        started.release();
        await lateDetail.wait;
        await route.fulfill({ json: longPort }).catch(() => {});
        finished.release();
      });
      await page.goto(catalog + '?id=' + port.id);
      await started.wait;
      try {
        await close.click();
        await expect(search).toBeFocused();
      } finally { lateDetail.release(); }
      await finished.wait;
      await expect(dialog).toHaveCount(0);
      await expect(second).toBeVisible();
    } finally {
      const reset = await page.request.post(settingsPath, {
        headers, data: { operation: 'reset_category', category: 'appearance', revision },
      });
      expect(reset.ok()).toBe(true);
    }
  });
}

for (const locale of ['ru', 'en'] as const) {
  test(`REV-04 clears the retired confirmation with a final message (${locale})`, async ({ page, baseURL }, info) => {
    const ru = locale === 'ru';
    const origin = baseURL!;
    const login = process.env.NETMAP_R0201_TEST_LOGIN!;
    const key = 'netmap.library.operation.' + login;
    const operation = randomUUID();
    const headers = { origin, 'X-NetMap-CSRF': '1',
      'X-NetMap-Settings-Context': (await (await page.request.get('/api/auth/protected',
        { headers: { origin } })).json()).settings_context };
    const settings = '/api/auth/settings';
    let { revision } = await (await page.request.get(settings, { headers })).json();
    try {
      const changed = await page.request.post(settings, { headers, data: { operation: 'set', id: 'ui.locale', value: locale, revision } });
      expect(changed.ok()).toBe(true);
      ({ revision } = await changed.json());
      const requests: string[] = [];
      await page.route(api + '/operations/' + operation, (route) => {
        requests.push(route.request().method());
        return route.fulfill({ json: { status: 'retired_operation', id: null, action: null } });
      });
      let writes = 0;
      await page.route(api + '/operations', (route) => { writes++; return route.abort(); });
      await page.goto('/start');
      await page.evaluate(({ key, operation }) => sessionStorage.setItem(key, operation), { key, operation });
      await page.goto(catalog);
      await expect(page.getByRole('status').filter({ hasText: ru
        ? 'Операция отменена. Действие больше недоступно, изменения не внесены.'
        : 'Operation cancelled. This action is no longer available. No changes were made.' })).toBeVisible();
      await expect(page.getByRole('button', { name: ru ? 'Проверить исход' : 'Check outcome', exact: true })).toHaveCount(0);
      await expect(page.getByRole('button', { name: ru ? 'Создать' : 'Create', exact: true })).toBeEnabled();
      expect(await page.evaluate((key) => sessionStorage.getItem(key), key)).toBeNull();
      await page.screenshot({ path: info.outputPath('retired-outcome.png') });
      await page.reload();
      await expect(page.getByRole('button', { name: ru ? 'Создать' : 'Create', exact: true })).toBeEnabled();
      expect(requests).toEqual(['GET']);
      expect(writes).toBe(0);
    } finally {
      expect((await page.request.post(settings, { headers,
        data: { operation: 'reset_category', category: 'appearance', revision } })).ok()).toBe(true);
    }
  });
}

test('REV-10 submits exact row revisions, preserves edit drafts and recovers the original lifecycle receipt', async ({ page }, info) => {
  let latest = sameName;
  const updatedRevision = randomUUID();
  await page.route(api + '/authority', (route) => route.fulfill({ json: 'operator' }));
  await page.route(rowsPath, (route) => route.fulfill({ json: portPage([port, latest]) }));
  await page.route(api + '/port-types/' + sameName.id, (route) => route.fulfill({ json: latest }));
  const posts: Record<string, unknown>[] = [];
  await page.route(api + '/operations', async (route) => {
    const change = route.request().postDataJSON();
    posts.push(change);
    if (posts.length === 1) {
      latest = { ...latest, revision: updatedRevision, color: '#AABBCC' };
      return route.fulfill({ json: { status: 'revision_conflict', action: 'edit', id: sameName.id } });
    }
    if (posts.length === 2) return route.fulfill({ json: { status: 'applied', action: 'edit', id: sameName.id } });
    latest = { ...latest, active: true };
    return route.abort('failed');
  });
  const outcomeReads: string[] = [];
  await page.route(api + '/operations/*', (route) => {
    outcomeReads.push(route.request().url().split('/').at(-1)!);
    return route.fulfill({ json: { status: 'applied', action: 'restore', id: sameName.id } });
  });
  await page.goto(catalog);
  const dialog = page.getByRole('dialog');
  const second = page.locator(`[data-port-id="${sameName.id}"]`);
  const edit = second.getByRole('button', { name: /^Изменить · / });
  const restore = second.getByRole('button', { name: /^Разархивировать · / });
  const confirm = dialog.getByRole('button', { name: 'Подтвердить', exact: true });
  const review = dialog.getByRole('button', { name: 'Продолжить', exact: true });
  await expect(page.getByRole('button', { name: /^Удалить · / })).toHaveCount(0);
  await expect(edit).toBeEnabled();
  await edit.focus();
  await expect(edit).toHaveCSS('outline-style', 'solid');
  expect((await edit.boundingBox())?.width).toBe((await restore.boundingBox())?.width);
  await edit.press('Enter');
  await expect(page).toHaveURL(catalog);
  const draft = 'Preserved operator draft';
  await dialog.getByLabel('Название').fill(draft);
  await review.click();
  await expect(dialog).toHaveAccessibleDescription(new RegExp(sameName.id));
  await confirm.click();
  await expect(dialog).toContainText('Запись изменилась');
  await expect(dialog.getByLabel('Название')).toHaveValue(draft);
  await dialog.getByRole('button', { name: 'Сверить с актуальной записью' }).click();
  await expect(dialog).toContainText('#AABBCC');
  await dialog.getByRole('button', { name: 'Продолжить с моим вводом' }).click();
  await review.click();
  await confirm.click();
  await expect(dialog).toHaveCount(0);
  await expect(edit).toBeFocused();
  expect(posts[0]).toMatchObject({ action: 'edit', id: sameName.id, expected_revision: sameName.revision, confirmed: true, data: { name: draft } });
  expect(posts[1]).toMatchObject({ action: 'edit', id: sameName.id, expected_revision: updatedRevision, confirmed: true, data: { name: draft } });
  expect(posts[1].operation_id).not.toBe(posts[0].operation_id);

  await expect(restore).toBeEnabled();
  await restore.press('Enter');
  await expect(dialog).toHaveAccessibleDescription(new RegExp(sameName.id + '.*снова будет доступен'));
  await expect(dialog.getByRole('button', { name: 'Отмена' })).toBeFocused();
  await page.screenshot({ path: info.outputPath('restore-confirmation.png') });
  await confirm.click();
  await expect(page.getByRole('button', { name: 'Проверить исход' })).toBeEnabled();
  await page.reload();
  await expect(page.getByText('Изменение сохранено.')).toBeVisible();
  expect(posts).toHaveLength(3);
  expect(posts[2]).toMatchObject({ action: 'restore', id: sameName.id, expected_revision: updatedRevision, confirmed: true });
  expect(outcomeReads).toEqual([posts[2].operation_id]);
  await expect(page).toHaveURL(catalog);
});

test('REV-10 removes forbidden row actions on write denial even if authority refresh fails', async ({ page }) => {
  let fail = false;
  const lateAuthority = deferred();
  const lateStarted = deferred();
  let reads = 0;
  await page.route(api + '/authority', async (route) => {
    reads++;
    if (fail) return route.fulfill(unavailable);
    if (reads > 1) {
      lateStarted.release();
      await lateAuthority.wait;
    }
    await route.fulfill({ json: 'operator' }).catch(() => {});
  });
  await page.route(api + '/operations', (route) => {
    fail = true;
    return route.fulfill(denied);
  });
  await page.goto(catalog);
  await page.getByRole('button', { name: /^Архивировать · / }).click();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await lateStarted.wait;
  try {
    await page.getByRole('dialog').getByRole('button', { name: 'Подтвердить' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.locator('.catalog-row-actions')).toHaveCount(0);
    await expect.poll(() => reads).toBeGreaterThanOrEqual(3);
  } finally { lateAuthority.release(); }
  await page.getByRole('button', { name: properties, exact: true }).click();
  await expect(page.getByRole('dialog').getByLabel('UUID')).toHaveValue(port.id);
  await expect(page.locator('.catalog-row-actions')).toHaveCount(0);
});

test('REV-10 administrator runs lifecycle from the row against the live API', async ({ page }) => {
  await page.unroute(rowsPath);
  await page.goto(catalog);
  const search = page.getByRole('searchbox');
  const dialog = page.getByRole('dialog');
  const confirm = dialog.getByRole('button', { name: 'Подтвердить', exact: true });
  const name = 'Corrective lifecycle ' + randomUUID();
  await search.fill(name);
  await page.getByRole('button', { name: /^Состояние ·/ }).click();
  await page.getByRole('button', { name: 'Очистить фильтр' }).click();
  await page.getByRole('button', { name: 'Применить', exact: true }).click();
  await page.getByRole('button', { name: 'Создать', exact: true }).click();
  await dialog.getByLabel('Название').fill(name);
  await dialog.getByRole('button', { name: 'Продолжить', exact: true }).click();
  const created = page.waitForResponse((response) =>
    response.request().method() === 'POST' && response.url().endsWith('/api/auth/library/operations'));
  await confirm.click();
  const result = await (await created).json();
  expect(result).toMatchObject({ status: 'applied', action: 'create' });
  const row = page.locator(`[data-port-id="${result.id}"]`);
  const propertiesButton = row.getByRole('button', { name: 'Свойства типа окончания · ' + name, exact: true });
  for (const action of ['Архивировать', 'Разархивировать', 'Удалить']) {
    await row.getByRole('button', { name: action + ' · ' + name, exact: true }).click();
    await expect(dialog).toHaveAccessibleDescription(new RegExp(result.id));
    await expect(page).toHaveURL(catalog);
    await confirm.click();
    await expect(dialog).toHaveCount(0);
    await expect(action === 'Удалить' ? search : propertiesButton).toBeFocused();
  }
  await expect(row).toHaveCount(0);
});

test('REV-11/13 stages checkbox choices across option pages, ignores late options and distinguishes empty results', async ({ page }) => {
  const late = deferred();
  const lateStarted = deferred();
  const lateFinished = deferred();
  const lateRows = deferred();
  const rowsStarted = deferred();
  const rowsFinished = deferred();
  const appliedQueries: Record<string, unknown>[] = [];
  let fail = true;
  await page.route(api + '/authority', (route) => route.fulfill({ json: 'auditor' }));
  await page.route(rowsPath, async (route) => {
    const body = route.request().postDataJSON();
    appliedQueries.push(body);
    if (body.q === 'stale rows') {
      rowsStarted.release();
      await lateRows.wait;
      await route.fulfill({ json: portPage([]) }).catch(() => {});
      rowsFinished.release();
      return;
    }
    if (body.q === 'error' && fail) return route.fulfill(unavailable);
    if (body.q === 'empty catalog') return route.fulfill({ json: { ...portPage([]), has_any: false } });
    await route.fulfill({ json: portPage(body.filters.name ? [] : [port]) });
  });
  await page.route(optionsPath, async (route) => {
    const body = route.request().postDataJSON();
    if (body.search === 'late') {
      lateStarted.release();
      await late.wait;
      await route.fulfill({ json: { values: ['Old value'], next_cursor: null } }).catch(() => {});
      lateFinished.release();
      return;
    }
    const values = body.after || body.search ? ['Late page 26'] : [port.name];
    await route.fulfill({ json: { values, next_cursor: body.after || body.search ? null : port.name } });
  });
  await page.goto(catalog);
  const header = page.getByRole('button', { name: /^Название ·/ });
  const filter = page.getByRole('dialog', { name: 'Название', exact: true });
  const nameSearch = page.getByRole('searchbox', { name: 'Поиск по названию' });
  const optionsSearch = filter.getByRole('searchbox', { name: 'Поиск значений' });
  const selectAll = filter.getByRole('checkbox', { name: 'Выбрать все значения' });
  const apply = filter.getByRole('button', { name: 'Применить' });
  await header.press('Enter');
  await expect(optionsSearch).toBeFocused();
  await expect(selectAll).toBeChecked();
  await selectAll.press('Space');
  await expect(selectAll).not.toBeChecked();
  await filter.getByRole('checkbox', { name: port.name }).check();
  await expect(selectAll).toHaveJSProperty('indeterminate', true);
  await filter.getByRole('button', { name: 'Ещё значения' }).click();
  await filter.getByRole('checkbox', { name: 'Late page 26' }).check();
  await optionsSearch.fill('late');
  await lateStarted.wait;
  try {
    await optionsSearch.fill('latest');
    await expect(filter.getByRole('checkbox', { name: 'Late page 26' })).toBeChecked();
    await expect(filter.getByRole('checkbox', { name: port.name })).toBeChecked();
  } finally { late.release(); }
  await lateFinished.wait;
  await expect(filter.getByText('Old value')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(header).toBeFocused();
  await expect(header).toHaveAttribute('data-filtered', 'false');

  await header.press('Enter');
  await expect(optionsSearch).toBeFocused();
  await expect(selectAll).toBeChecked();
  await selectAll.press('Space');
  await expect(selectAll).not.toBeChecked();
  await apply.click();
  await expect(page.getByText('Нет записей, соответствующих поиску и фильтрам.')).toBeVisible();
  expect(appliedQueries.at(-1)).toMatchObject({ filters: { name: { mode: 'include', values: [] } }, page: 1 });
  await expect(header).toHaveAttribute('data-filtered', 'true');
  await header.click();
  await filter.getByRole('button', { name: 'Очистить фильтр' }).click();
  await apply.click();
  await expect(page.getByRole('button', { name: properties, exact: true })).toBeVisible();
  expect(appliedQueries.at(-1)?.filters).not.toHaveProperty('name');

  await nameSearch.fill('empty catalog');
  await expect(page.getByText('Справочник пуст.')).toBeVisible();
  await nameSearch.fill('error');
  const retry = page.getByRole('button', { name: 'Обновить', exact: true });
  await expect(retry).toBeVisible();
  fail = false;
  await retry.click();
  await expect(page.getByRole('button', { name: properties, exact: true })).toBeVisible();
  await nameSearch.fill('stale rows');
  await rowsStarted.wait;
  try {
    const fresh = page.waitForResponse((response) =>
      response.url().endsWith('/port-types/query') && response.request().postDataJSON().q === 'fresh rows');
    await nameSearch.fill('fresh rows');
    await fresh;
    await expect(page.getByRole('button', { name: properties, exact: true })).toBeEnabled();
  } finally { lateRows.release(); }
  await rowsFinished.wait;
  await expect(page.getByRole('button', { name: properties, exact: true })).toBeEnabled();
});

test('REV-12 follows the server-clamped page after deleting the last row', async ({ page }) => {
  let deleted = false;
  await page.route(api + '/authority', (route) => route.fulfill({ json: 'administrator' }));
  await page.route(rowsPath, (route) => {
    const query = route.request().postDataJSON();
    return route.fulfill({ json: !deleted && query.page === 2 ? portPage([sameName], 26, 2)
      : portPage([port], deleted ? 25 : 26) });
  });
  await page.route(api + '/operations', (route) => {
    expect(route.request().postDataJSON()).toMatchObject({
      action: 'delete', id: sameName.id, expected_revision: sameName.revision, confirmed: true,
    });
    deleted = true;
    return route.fulfill({ json: { status: 'applied', action: 'delete', id: sameName.id } });
  });
  await page.goto(catalog);
  await page.getByRole('button', { name: 'Страница 2', exact: true }).click();
  await expect(page.getByText('Строки 26–26 из 26')).toBeVisible();
  await page.getByRole('button', { name: /^Удалить · / }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Подтвердить' }).click();
  await expect(page.getByText('Строки 1–25 из 25')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Страница 1', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('button', { name: 'Страница 2', exact: true })).toHaveCount(0);
  await expect(page.getByRole('searchbox')).toBeFocused();
});

test('REV-13 facet denial clears the catalog even if an earlier row response arrives later', async ({ page }) => {
  let deniedRows = false;
  const late = deferred();
  const started = deferred();
  const finished = deferred();
  await page.route(api + '/authority', (route) => route.fulfill(deniedRows ? unavailable : { json: 'auditor' }));
  await page.route(rowsPath, async (route) => {
    if (route.request().postDataJSON().q) {
      started.release();
      await late.wait;
      await route.fulfill({ json: portPage([port]) }).catch(() => {});
      finished.release();
    } else await route.fulfill({ json: portPage([port]) });
  });
  await page.route(optionsPath, (route) => { deniedRows = true; return route.fulfill(denied); });
  await page.goto(catalog);
  await expect(page.getByRole('button', { name: properties, exact: true })).toBeVisible();
  await page.getByRole('searchbox').fill('pending');
  await started.wait;
  try {
    await page.getByRole('button', { name: /^Название ·/ }).click();
    await expect(page.getByText('У вас нет права читать справочник.')).toBeVisible();
    await expect(page.locator('.port-type-table')).toHaveCount(0);
    await expect(page.locator('.column-filter')).toHaveCount(0);
  } finally { late.release(); }
  await finished.wait;
  await expect(page.getByRole('button', { name: properties, exact: true })).toHaveCount(0);
});
