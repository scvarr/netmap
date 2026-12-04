import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';

function compose(...args: string[]) {
  const project = process.env.NETMAP_TEST_PROJECT;
  const envFile = process.env.NETMAP_TEST_ENV_FILE;
  if (!project?.startsWith('netmap-r01-01-') || !envFile) throw new Error('Supply an isolated verification project.');
  return execFileSync('docker', ['compose', '--env-file', envFile, '-p', project, ...args], {
    cwd: resolve(process.cwd(), '..'), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function reset() {
  const id = compose('exec', '-T', 'backend', 'python', '-m', 'app.auth_admin', 'prepare-reset');
  expect(id).toMatch(/^[a-f0-9-]{36}$/);
  expect(compose('exec', '-T', 'backend', 'python', '-m', 'app.auth_admin', 'reset-admin-password', id)).toBe('applied');
}

test('local sign-in, forced change, reload and sign-out', async ({ page }, info) => {
  const login = process.env.NETMAP_TEST_ADMIN_LOGIN;
  const initial = process.env.NETMAP_TEST_ADMIN_PASSWORD;
  if (!login || !initial) throw new Error('Supply the isolated browser test credentials.');
  reset();
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Вход', exact: true })).toBeFocused();
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'dark');
  await page.getByLabel('Тема').selectOption('light');
  await expect(page.locator('html')).toHaveCSS('background-color', 'rgb(238, 242, 246)');
  await page.screenshot({ path: info.outputPath('01-login-light-ru.png') });
  await expect(page.getByText(/^Версия \d/)).toBeVisible();

  await page.getByRole('heading', { name: 'Вход', exact: true }).focus();
  await page.keyboard.press('Tab');
  const user = page.getByLabel('Имя пользователя');
  await expect(user).toBeFocused();
  await expect(user).toHaveCSS('outline-style', 'solid');
  await user.fill(login);
  const password = page.getByLabel('Пароль', { exact: true });
  await expect(password).toHaveAttribute('autocomplete', 'current-password');
  await password.fill('incorrect temporary test phrase');
  await page.getByRole('button', { name: 'Показать пароль' }).click();
  await expect(password).toHaveAttribute('type', 'text');
  await page.getByRole('button', { name: 'Скрыть пароль' }).click();
  await password.press('Enter');
  await expect(page.getByRole('alert')).toHaveText('Неверное имя пользователя или пароль.');
  let releaseLogin!: () => void;
  const holdLogin = new Promise<void>((resolve) => { releaseLogin = resolve; });
  let submissions = 0;
  await page.route('**/api/auth/login', async (route) => {
    submissions += 1;
    await holdLogin;
    await route.continue();
  });
  await password.fill(initial);
  await password.press('Enter');
  try {
    await expect(page.getByRole('button', { name: 'Вход…' })).toBeDisabled();
    await page.locator('form').dispatchEvent('submit');
  } finally {
    releaseLogin();
  }
  await expect(page.getByRole('heading', { name: 'Смена пароля' })).toBeFocused();
  expect(submissions).toBe(1);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Смена пароля' })).toBeVisible();

  await page.getByLabel('Язык').selectOption('en');
  await page.getByLabel('Theme').selectOption('dark');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.locator('html')).toHaveCSS('background-color', 'rgb(17, 24, 32)');
  await expect(page.getByRole('heading', { name: 'Change password' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath('02-change-dark-en.png') });
  const newPassword = randomUUID() + ' temporary test phrase';
  await page.getByLabel('Current password', { exact: true }).fill(initial);
  await page.getByLabel('New password', { exact: true }).fill(newPassword);
  const confirmation = page.getByLabel('Confirm new password', { exact: true });
  await expect(confirmation).toHaveAttribute('autocomplete', 'new-password');
  await confirmation.fill('different temporary test phrase');
  await confirmation.press('Enter');
  await expect(page.getByRole('alert')).toHaveText('The new passwords do not match.');
  await confirmation.fill(newPassword);
  await confirmation.press('Enter');
  await expect(page.getByRole('heading', { name: 'NetMap access' })).toBeFocused();
  await expect(page.getByRole('status')).toHaveText('Password changed.');
  await expect(page.getByText(login, { exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath('03-protected-dark-en.png') });
  await page.reload();
  await expect(page.getByRole('heading', { name: 'NetMap access' })).toBeVisible();
  const storage = await page.evaluate(() => [Object.keys(localStorage).sort(), Object.keys(sessionStorage)]);
  expect(storage).toEqual([['netmap.locale', 'netmap.theme'], []]);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeFocused();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
});

test('real backend outage and retry', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'The same network recovery is exercised once.');
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Вход' })).toBeVisible();
  compose('stop', 'backend');
  try {
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Сервер недоступен' })).toBeFocused({ timeout: 10000 });
    await expect(page.getByRole('alert')).toBeVisible();
    await page.screenshot({ path: info.outputPath('04-unavailable-light-ru.png') });
  } finally {
    compose('up', '--wait', 'backend');
  }
  await page.getByRole('button', { name: 'Повторить проверку' }).click();
  await expect(page.getByRole('heading', { name: 'Вход' })).toBeFocused({ timeout: 10000 });
});
