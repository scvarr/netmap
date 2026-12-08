import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';

const catalog = '/catalogs/port-types';
const api = '**/api/auth/library';
const port = {
  id: '39b3d2c3-b15b-4eaf-85cf-69e5e67e53d3', revision: randomUUID(),
  name: 'Corrective PortType', medium: 'FIBER', members: ['A', 'B'], cardinality: 2,
  color: '#426E99', description: null, active: true,
};
const assignedGroup = { group_id: randomUUID(), name: 'Corrective assigned group', role: 'operator',
  revision: randomUUID(), protected: false };
const lateGroup = { group_id: randomUUID(), name: 'Corrective late group', role: null, revision: null, protected: false };
const denied = { status: 403, json: { code: 'library_access_denied' } };
const unavailable = { status: 503, json: { code: 'unavailable' } };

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
  await page.route(api + '/port-types?*', (route) => route.fulfill({ json: { items: [port], next_cursor: null } }));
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
      await page.goto(catalog + '?id=' + port.id);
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
      await expect(page.getByRole('button', { name: port.name, exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Удалить', exact: true })).toHaveCount(0);
      await expect(page).toHaveURL(new RegExp(port.id + '$'));
      await expect.poll(() => authorityReads).toBeGreaterThanOrEqual(3);
      staleGroup.release();
      staleAuthority.release();
      await staleAuthorityFinished.wait;
      if (surface === 'group picker') await staleGroupFinished.wait;
      await expect(page.getByText(lateGroup.name)).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Доступ к библиотеке', exact: true })).toHaveCount(0);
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
  await expect(page.getByRole('button', { name: port.name, exact: true })).toBeVisible();
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(generation);
  await page.route(api + '/authority', (route) => route.fulfill({ body: 'null', contentType: 'application/json' }));
  await page.reload();
  await expect(page.getByText('У вас нет права читать справочник.')).toBeVisible();
  await expect(retry).toHaveCount(0);
  await expect(page.getByRole('button', { name: port.name, exact: true })).toHaveCount(0);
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
        await page.route(api + '/port-types/' + port.id, (route) => route.fulfill({ json: { ...port, active: entry.active } }));
        await page.goto(catalog + '?id=' + port.id);
        const trigger = page.getByRole('button', { name: entry[locale], exact: true });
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
