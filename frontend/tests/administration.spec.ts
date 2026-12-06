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

test('administration tabs, confirmed access changes and receipt recovery', async ({ page, browser, baseURL }, info) => {
  const owner = process.env.NETMAP_TEST_ADMIN_LOGIN;
  const initial = process.env.NETMAP_TEST_ADMIN_PASSWORD;
  if (!owner || !initial || !baseURL) throw new Error('Supply isolated browser test credentials and origin.');
  if (info.project.name === 'desktop') await page.setViewportSize({ width: 1440, height: 1000 });
  resetInitialAdministrator();
  const suffix = randomUUID().slice(0, 8);
  const localLogin = 'r0104-' + suffix;
  const groupName = 'Группа ' + suffix;
  const localInitial = 'temporary-local-password-' + randomUUID();
  await page.goto('/start');
  await signIn(page, owner, initial);
  await replacePassword(page, initial, 'changed-owner-password-' + randomUUID());
  await page.getByRole('button', { name: /^(Настройки|Settings)$/ }).click();
  await page.locator('[id="setting-ui.locale"]').selectOption('ru');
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
  await page.getByRole('button', { name: 'Administration', exact: true }).click();
  await page.getByRole('button', { name: 'Groups', exact: true }).click();
  await expect(page.getByRole('searchbox', { name: 'Search by name' })).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: groupName })).toContainText('Absent');
  await page.screenshot({ path: info.outputPath('groups-en.png') });
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.locator('[id="setting-ui.locale"]').selectOption('ru');
  await expect(page.getByRole('button', { name: 'Администрирование', exact: true })).toBeVisible();
});
