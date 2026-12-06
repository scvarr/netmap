import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

function resetInitialAdministrator() {
  const project = process.env.NETMAP_TEST_PROJECT;
  const envFile = process.env.NETMAP_TEST_ENV_FILE;
  if (!project?.startsWith('netmap-r01-04-browser') || !envFile) {
    throw new Error('Supply the isolated R01-04 browser project.');
  }
  const compose = (...args: string[]) => execFileSync(
    'docker', ['compose', '--env-file', envFile, '-p', project, 'exec', '-T', 'backend', 'python', '-m', 'app.auth_admin', ...args],
    { cwd: resolve(process.cwd(), '..'), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  ).trim();
  const id = compose('prepare-reset');
  expect(compose('reset-admin-password', id)).toBe('applied');
}

async function signIn(page: Page, login: string, password: string) {
  await page.getByLabel('Имя пользователя').fill(login);
  await page.getByLabel('Пароль', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Войти', exact: true }).click();
}

async function replacePassword(page: Page, initial: string, password: string) {
  await page.getByLabel('Текущий пароль', { exact: true }).fill(initial);
  await page.getByLabel('Новый пароль', { exact: true }).fill(password);
  await page.getByLabel('Подтверждение пароля', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Изменить пароль', exact: true }).click();
  await expect(page).toHaveURL(/\/start$/);
}

async function signInAsAdministrator(page: Page) {
  const owner = process.env.NETMAP_TEST_ADMIN_LOGIN;
  const initial = process.env.NETMAP_TEST_ADMIN_PASSWORD;
  if (!owner || !initial) throw new Error('Supply isolated browser test credentials.');
  resetInitialAdministrator();
  await page.goto('/start');
  await signIn(page, owner, initial);
  await replacePassword(page, initial, 'changed-owner-password-' + randomUUID());
  await page.getByRole('button', { name: /^(Настройки|Settings)$/ }).click();
  await page.locator('[id="setting-ui.locale"]').selectOption('ru');
  await expect(page.getByRole('button', { name: 'Администрирование', exact: true })).toBeVisible();
  return owner;
}

async function expectGlobalMenu(page: Page, labels: string[], accountName: string) {
  const nav = page.getByRole('navigation', { name: 'NetMap' });
  const brand = nav.getByRole('link', { name: 'NetMap' });
  await expect(brand.or(nav.getByRole('button'))).toHaveText(['NetMap', ...labels]);
  await brand.focus();
  for (const label of labels) {
    await page.keyboard.press('Tab');
    await expect(nav.getByRole('button', { name: label, exact: true })).toBeFocused();
  }
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: accountName })).toBeFocused();
}

test('administration tabs, confirmed access changes and receipt recovery', async ({ page, browser, baseURL }, info) => {
  if (!baseURL) throw new Error('Supply the isolated browser test origin.');
  if (info.project.name === 'desktop') await page.setViewportSize({ width: 1440, height: 1000 });
  const owner = await signInAsAdministrator(page);
  const suffix = randomUUID().slice(0, 8);
  const localLogin = 'r0104-' + suffix;
  const groupName = 'Группа ' + suffix;
  const localInitial = 'temporary-local-password-' + randomUUID();
  await expectGlobalMenu(page, ['Администрирование', 'Окна', 'Настройки'], `Меню пользователя: ${owner}`);
  await page.getByRole('button', { name: 'Администрирование', exact: true }).click();
  await page.getByRole('button', { name: 'Пользователи', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Пользователи' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('heading', { name: 'Пользователи' })).toBeFocused();
  const create = page.getByRole('button', { name: 'Создать пользователя' });
  await create.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Логин', { exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(create).toBeFocused();
  await create.click();
  await dialog.getByLabel('Логин', { exact: true }).fill(localLogin);
  await dialog.getByLabel('Начальный пароль').fill(localInitial);
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: 'Отмена' })).toBeFocused();

  let posts = 0;
  let failRefresh = false;
  await page.route('**/api/auth/administration', async (route) => {
    if (route.request().method() !== 'POST') {
      if (!failRefresh) return route.continue();
      failRefresh = false;
      return route.abort();
    }
    posts++;
    const committed = await route.fetch();
    expect((await committed.json()).status).toBe('applied');
    failRefresh = true;
    await route.abort();
  });
  const receipt = page.waitForResponse((response) =>
    response.url().includes('/auth/administration/operations/') && response.ok());
  await dialog.getByRole('button', { name: 'Подтвердить' }).click();
  expect((await (await receipt).json()).status).toBe('applied');
  await expect(page.getByText('Изменение применено. Не удалось обновить таблицу.')).toBeVisible();
  await page.getByRole('button', { name: 'Повторить чтение' }).click();
  await expect(page.getByText('Изменение применено.', { exact: true })).toBeVisible();
  expect(posts).toBe(1);
  await page.unroute('**/api/auth/administration');
  await page.getByRole('searchbox', { name: 'Поиск по логину' }).fill(localLogin);
  const userRow = page.getByRole('row').filter({ hasText: localLogin });
  await expect(userRow).toContainText('Ожидает смены пароля');
  await expect(page.getByRole('table').getByRole('row')).toHaveCount(2);
  await page.screenshot({ path: info.outputPath('users.png') });

  await page.getByRole('button', { name: 'Администрирование', exact: true }).click();
  await page.getByRole('button', { name: 'Группы', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Группы' })).toHaveAttribute('aria-selected', 'true');
  const personal = page.getByRole('row').filter({ hasText: localLogin });
  await expect(personal).toContainText('Персональная');
  await expect(personal.getByRole('button', { name: 'Изменить членство' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Создать группу' }).click();
  await dialog.getByLabel('Название').fill(groupName);
  await dialog.getByRole('button', { name: 'Подтвердить' }).click();

  const row = page.getByRole('row').filter({ hasText: groupName });
  await row.getByRole('button', { name: 'Изменить членство' }).click();
  await dialog.getByLabel('Пользователи').selectOption({ label: localLogin });
  expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath('membership.png') });
  await dialog.getByRole('button', { name: 'Подтвердить' }).click();
  await row.getByRole('button', { name: 'Предоставить доступ' }).click();
  await dialog.getByRole('button', { name: 'Подтвердить' }).click();
  await expect(row).toContainText('Разрешён');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath('groups.png') });

  await page.goBack();
  await expect(page.getByRole('tab', { name: 'Пользователи' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('searchbox', { name: 'Поиск по логину' })).toHaveValue(localLogin);
  await page.goForward();
  await expect(page.getByRole('tab', { name: 'Группы' })).toHaveAttribute('aria-selected', 'true');
  await page.reload();
  await expect(row).toContainText('Разрешён');

  const other = await browser.newContext({ baseURL });
  try {
    const member = await other.newPage();
    await member.goto('/login');
    await signIn(member, localLogin, localInitial);
    await replacePassword(member, localInitial, 'changed-local-password-' + randomUUID());
    await expect(member.getByRole('button', { name: 'Администрирование', exact: true })).toHaveCount(0);
    await member.goto('/administration/groups');
    await expect(member).toHaveURL(/\/start$/);
    await row.getByRole('button', { name: 'Отозвать доступ' }).click();
    await dialog.getByRole('button', { name: 'Подтвердить' }).click();
    await expect(row.getByRole('button', { name: 'Предоставить доступ' })).toBeVisible();
    await member.reload();
    await expect(member).toHaveURL(/\/login$/);
  } finally {
    await other.close();
  }

  await page.getByRole('button', { name: 'Настройки', exact: true }).click();
  await page.locator('[id="setting-ui.locale"]').selectOption('en');
  await expectGlobalMenu(page, ['Administration', 'Windows', 'Settings'], `User menu: ${owner}`);
  await page.getByRole('button', { name: 'Administration', exact: true }).click();
  await page.getByRole('button', { name: 'Groups', exact: true }).click();
  await expect(page.getByRole('searchbox', { name: 'Search by name' })).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: groupName })).toContainText('Absent');
  await page.screenshot({ path: info.outputPath('groups-en.png') });
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.locator('[id="setting-ui.locale"]').selectOption('ru');
  await expect(page.getByRole('button', { name: 'Администрирование', exact: true })).toBeVisible();
});

test('Windows uses one row per tab and keeps activate and close independent', async ({ page }, info) => {
  if (info.project.name === 'desktop') await page.setViewportSize({ width: 1440, height: 1000 });
  await signInAsAdministrator(page);

  for (const [locale, theme, administration, windows, settings, users, groups, closeSettings, closeUsers, closeGroups] of [
    ['ru', 'light', 'Администрирование', 'Окна', 'Настройки', 'Пользователи', 'Группы',
      'Закрыть настройки', 'Закрыть пользователей', 'Закрыть группы'],
    ['en', 'dark', 'Administration', 'Windows', 'Settings', 'Users', 'Groups',
      'Close settings', 'Close Users', 'Close Groups'],
  ]) {
    await page.locator('[id="setting-ui.theme"]').selectOption(theme);
    await page.locator('[id="setting-ui.locale"]').selectOption(locale);
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await expect(page.locator('html')).toHaveAttribute('lang', locale);

    const menu = page.getByRole('button', { name: windows, exact: true });
    const popup = page.locator('#window-actions');
    const activate = (name: string) => popup.getByRole('button', { name, exact: true });
    const openFromAdministration = async (label: string) => {
      await page.getByRole('button', { name: administration, exact: true }).click();
      await page.getByRole('button', { name: label, exact: true }).click();
      await expect(page.getByRole('tab', { name: label, exact: true })).toHaveAttribute('aria-selected', 'true');
    };
    await openFromAdministration(users);
    await openFromAdministration(groups);

    await menu.press('Enter');
    const rows = popup.locator('.window-actions-row');
    await expect(rows).toHaveCount(3);
    for (const [index, [name, close]] of [[settings, closeSettings], [users, closeUsers], [groups, closeGroups]].entries()) {
      const row = rows.nth(index);
      const label = row.getByRole('button', { name, exact: true });
      const cross = row.getByRole('button', { name: close, exact: true });
      await expect(row.getByRole('button')).toHaveCount(2);
      await expect(cross).toHaveAttribute('title', close);
      await expect(cross).toHaveText('');
      await expect(cross.locator('svg')).toHaveAttribute('aria-hidden', 'true');
      const [left, right] = await Promise.all([label.boundingBox(), cross.boundingBox()]);
      expect(left!.x + left!.width).toBeLessThanOrEqual(right!.x);
      expect(left!.y).toBe(right!.y);
    }
    await expect(activate(groups)).toHaveAttribute('aria-current', 'true');
    const background = (element: Element) => getComputedStyle(element).backgroundColor;
    expect(await rows.nth(2).evaluate(background)).not.toBe(await rows.nth(1).evaluate(background));
    await page.screenshot({ path: info.outputPath(`windows-${locale}-${theme}.png`) });

    await expect(activate(settings)).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(activate(closeSettings)).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(activate(users)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/administration\/users$/);

    await menu.click();
    await expect(activate(users)).toHaveAttribute('aria-current', 'true');
    await activate(closeGroups).click();
    await expect(page.getByRole('tab', { name: groups, exact: true })).toHaveCount(0);
    await expect(page.getByRole('tab', { name: users, exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect(page).toHaveURL(/\/administration\/users$/);

    await menu.press('Enter');
    await activate(closeUsers).press('Enter');
    await expect(page.getByRole('tab', { name: users, exact: true })).toHaveCount(0);
    await expect(page).toHaveURL(/\/start$/);
    await page.getByRole('button', { name: settings, exact: true }).click();
  }
  await page.locator('[id="setting-ui.locale"]').selectOption('ru');
  await page.locator('[id="setting-ui.theme"]').selectOption('system');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'system');
});

test('older response cannot clear a newer intent after reopening the tab', async ({ page }) => {
  const olderSettled = Promise.withResolvers<void>();
  const olderCommitted = Promise.withResolvers<string>();
  const newerCommitted = Promise.withResolvers<string>();
  const sendOlder = Promise.withResolvers<void>();
  await page.exposeFunction('olderAdministrationResponseSettled', () => olderSettled.resolve());
  await page.addInitScript(() => {
    const fetchRequest = window.fetch.bind(window);
    let first = true;
    window.fetch = async (input, init) => {
      const isOlder = first && input === '/api/auth/administration' && init?.method === 'POST';
      if (isOlder) first = false;
      const response = await fetchRequest(input, init);
      if (isOlder) {
        const parse = response.json.bind(response);
        response.json = async () => {
          const result = await parse();
          // Wait a browser task so the application's response continuations have run.
          setTimeout(() => {
            void (window as Window & { olderAdministrationResponseSettled: () => Promise<void> })
              .olderAdministrationResponseSettled();
          }, 0);
          return result;
        };
      }
      return response;
    };
  });
  const owner = await signInAsAdministrator(page);
  const key = 'netmap.administration.operation.' + owner;
  const names = ['Older ' + randomUUID(), 'Newer ' + randomUUID()];
  const posted: string[] = [];

  await page.route('**/api/auth/administration', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    const { name, operation_id: id } = route.request().postDataJSON();
    posted.push(id);
    const committed = await route.fetch();
    expect((await committed.json()).status).toBe('applied');
    if (name === names[0]) {
      olderCommitted.resolve(id);
      await sendOlder.promise;
      await route.fulfill({ response: committed });
    } else {
      newerCommitted.resolve(id);
      // Leave the browser without this response so reopening must read its receipt.
    }
  });

  async function createGroup(name: string) {
    await page.getByRole('button', { name: 'Создать группу' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Название').fill(name);
    await dialog.getByRole('button', { name: 'Подтвердить' }).click();
  }

  try {
    await page.getByRole('button', { name: 'Администрирование', exact: true }).click();
    await page.getByRole('button', { name: 'Группы', exact: true }).click();
    await createGroup(names[0]);
    const older = await olderCommitted.promise;
    await page.getByRole('tab', { name: 'Настройки', exact: true }).click();
    const recovered = page.waitForResponse((response) =>
      response.url().endsWith('/operations/' + older) && response.ok());
    await page.getByRole('tab', { name: 'Группы', exact: true }).click();
    expect((await (await recovered).json()).status).toBe('applied');
    await expect(page.getByRole('row').filter({ hasText: names[0] })).toBeVisible();
    await createGroup(names[1]);
    const newer = await newerCommitted.promise;
    expect(newer).not.toBe(older);
    expect(await page.evaluate((storageKey) => sessionStorage.getItem(storageKey), key)).toBe(newer);

    sendOlder.resolve();
    await olderSettled.promise;
    expect(await page.evaluate((storageKey) => sessionStorage.getItem(storageKey), key)).toBe(newer);
    await expect(page.getByText('Применение…', { exact: true })).toBeVisible();
    const recoveredNewer = page.waitForResponse((response) =>
      response.url().endsWith('/operations/' + newer) && response.ok());
    await page.reload();
    expect((await (await recoveredNewer).json()).status).toBe('applied');
    await expect(page.getByRole('row').filter({ hasText: names[1] })).toHaveCount(1);
    expect(await page.evaluate((storageKey) => sessionStorage.getItem(storageKey), key)).toBeNull();
    expect(posted).toEqual([older, newer]);
  } finally {
    sendOlder.resolve();
  }
});
