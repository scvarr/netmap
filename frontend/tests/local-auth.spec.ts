import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

function compose(...args: string[]) {
  const project = process.env.NETMAP_TEST_PROJECT;
  const envFile = process.env.NETMAP_TEST_ENV_FILE;
  if (!project || !/^netmap-r01-(01-|03a-browser-)/.test(project) || !envFile) {
    throw new Error('Supply an isolated verification project.');
  }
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
  await page.goto('/start');
  await expect(page.getByRole('heading', { name: 'Вход', exact: true })).toBeFocused();
  await expect(page).toHaveURL(/\/login$/);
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
  await page.goto('/start');
  await expect(page.getByRole('heading', { name: 'Смена пароля' })).toBeVisible();
  await expect(page).toHaveURL(/\/password$/);
  await expect(page.getByRole('link', { name: 'Стартовый центр' })).toHaveCount(0);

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
  await expect(page.getByRole('heading', { name: 'Стартовый центр' })).toBeFocused();
  await expect(page.getByRole('heading', { name: 'Стартовый центр' })).toHaveCSS('clip-path', 'inset(50%)');
  await expect(page.getByRole('link', { name: 'Стартовый центр' })).toHaveAttribute('aria-current', 'page');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Изменить пароль' })).toBeFocused();
  await expect(page.getByText('Пароль изменён.', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: `Меню пользователя: ${login}` })).toBeVisible();
  await expect(page.getByText('Сессия активна')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath('03-protected-system-ru.png') });
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Учётная запись', exact: true })).toBeVisible();
  expect(await page.locator('.start-center').evaluate((center) => {
    const task = center.querySelector('.start-task')!;
    return Math.abs(task.getBoundingClientRect().top - center.getBoundingClientRect().top
      - parseFloat(getComputedStyle(center).paddingTop));
  })).toBeLessThan(1);
  const storage = await page.evaluate(() => [Object.keys(localStorage).sort(), Object.keys(sessionStorage)]);
  expect(storage).toEqual([['netmap.locale', 'netmap.theme'], []]);
  await page.getByRole('button', { name: `Меню пользователя: ${login}` }).click();
  expect(await page.evaluate(() => {
    const menu = document.getElementById('user-actions')!.getBoundingClientRect();
    return menu.left >= 0 && menu.right <= innerWidth && document.documentElement.scrollWidth <= innerWidth;
  })).toBe(true);
  await page.getByRole('button', { name: 'Выйти' }).click();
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
    compose('start', 'backend');
  }
  await expect.poll(async () => (await page.request.get('/api/health', { timeout: 5000 })).ok(),
    { timeout: 15000 }).toBe(true);
  await page.getByRole('button', { name: 'Повторить проверку' }).click();
  await expect(page.getByRole('heading', { name: 'Вход' })).toBeFocused({ timeout: 10000 });
});

test('corrective focus and live system color scheme', async ({ page }, info) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Вход', exact: true })).toBeFocused();
  const root = page.locator('html');
  const language = page.getByLabel('Язык');
  const theme = page.getByLabel('Тема');
  const login = page.getByLabel('Имя пользователя');
  const button = page.getByRole('button', { name: 'Войти', exact: true });

  await page.keyboard.press('Shift+Tab');
  await expect(theme).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(language).toBeFocused();
  await expect(language).toHaveCSS('outline', 'rgb(40, 105, 183) solid 2px');
  await expect(language).toHaveCSS('outline-offset', '0px');
  await expect(language).toHaveCSS('border-top-color', 'rgba(0, 0, 0, 0)');
  await expect(language).toHaveCSS('appearance', 'none');
  await expect(root).toHaveCSS('background-color', 'rgb(238, 242, 246)');
  await page.keyboard.press('Alt+ArrowDown');
  await expect(page.locator('select:open')).toHaveCount(1);
  await expect(language.locator('option').first()).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await page.keyboard.press('Escape');
  await page.screenshot({ path: info.outputPath('focus-system-light.png') });

  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(root).toHaveCSS('background-color', 'rgb(17, 24, 32)');
  await expect(language).toHaveCSS('outline', 'rgb(139, 189, 255) solid 2px');
  await expect(language).toHaveCSS('color-scheme', 'dark');
  await page.keyboard.press('Alt+ArrowDown');
  await expect(page.locator('select:open')).toHaveCount(1);
  await expect(language.locator('option').first()).toHaveCSS('background-color', 'rgb(27, 36, 48)');
  await expect(language.locator('option').first()).toHaveCSS('color', 'rgb(226, 232, 240)');
  await expect(language).toBeFocused();
  await page.keyboard.press('Escape');
  await page.screenshot({ path: info.outputPath('focus-system-dark.png') });

  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(login).toBeFocused();
  await expect(login).toHaveCSS('outline', 'rgb(139, 189, 255) solid 2px');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(button).toBeFocused();
  await expect(button).toHaveCSS('outline', 'rgb(139, 189, 255) solid 2px');

  await page.emulateMedia({ colorScheme: 'light' });
  await expect(language).toHaveCSS('color-scheme', 'light');
  await expect(language.locator('option').first()).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await theme.selectOption('light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(root).toHaveCSS('background-color', 'rgb(238, 242, 246)');
});

async function openPasswordForm(page: Page, voluntary = false) {
  const login = process.env.NETMAP_TEST_ADMIN_LOGIN;
  let initial = process.env.NETMAP_TEST_ADMIN_PASSWORD;
  if (!login || !initial) throw new Error('Supply the isolated browser test credentials.');
  reset();
  await page.goto('/');
  await page.getByLabel('Имя пользователя').fill(login);
  await page.getByLabel('Пароль', { exact: true }).fill(initial);
  await page.getByRole('button', { name: 'Войти', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Смена пароля' })).toBeVisible();
  if (voluntary) {
    const active = randomUUID() + ' temporary test phrase';
    await page.getByLabel('Текущий пароль').fill(initial);
    await page.getByLabel('Новый пароль', { exact: true }).fill(active);
    await page.getByLabel('Подтверждение пароля').fill(active);
    await page.getByRole('button', { name: 'Изменить пароль', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Учётная запись', exact: true })).toBeVisible();
    initial = active;
    await page.getByRole('button', { name: 'Изменить пароль', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Смена пароля' })).toBeVisible();
  }
  const next = randomUUID() + ' temporary test phrase';
  await page.getByLabel('Текущий пароль').fill(initial);
  await page.getByLabel('Новый пароль', { exact: true }).fill(next);
  await page.getByLabel('Подтверждение пароля').fill(next);
  return { login, initial, next };
}

function passwordRequests(page: Page) {
  const methods: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/auth/password') methods.push(request.method());
  });
  return methods;
}

test('corrective password outcome when the committed response is lost', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'The same commit and replay boundary is exercised once.');
  const { login, next } = await openPasswordForm(page, true);
  const methods = passwordRequests(page);
  await page.route('**/api/auth/password', async (route) => {
    const request = route.request();
    // Forward to the real backend without a browser cookie jar. Discard its Set-Cookie with the response.
    const response = await fetch(request.url(), {
      method: 'POST', headers: await request.allHeaders(), body: request.postData(),
    });
    expect(response.status).toBe(200);
    expect((await response.json()).state).toBe('authenticated');
    await route.abort();
  }, { times: 1 });
  await page.getByRole('button', { name: 'Изменить пароль' }).click();
  await expect(page.getByRole('heading', { name: 'Сервер недоступен' })).toBeFocused();
  await expect(page.getByRole('status')).toHaveText('Не удалось подтвердить смену пароля.');
  await page.getByRole('button', { name: 'Повторить проверку' }).click();
  await expect(page.getByRole('heading', { name: 'Вход', exact: true })).toBeFocused();
  await expect(page.getByRole('status')).toContainText('Попробуйте войти вручную с новым паролем.');
  await page.reload();
  await expect(page.getByRole('status')).toContainText('Попробуйте войти вручную с новым паролем.');
  const stored = await page.evaluate(() => Object.entries(sessionStorage));
  expect(stored).toEqual([['netmap.passwordChangeUnconfirmed', '1']]);
  await page.screenshot({ path: info.outputPath('password-outcome-manual-sign-in.png') });

  await page.getByLabel('Имя пользователя').fill(login);
  await page.getByLabel('Пароль', { exact: true }).fill(next);
  await page.getByRole('button', { name: 'Войти', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Учётная запись', exact: true })).toBeVisible();
  await expect(page.getByRole('status')).toHaveCount(0);
  expect(await page.evaluate(() => sessionStorage.length)).toBe(0);
  expect(methods).toEqual(['POST']);
});

function database(sql: string) {
  return compose('exec', '-T', 'db', 'sh', '-c',
    'exec psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "$1"', 'netmap-test', sql);
}

test('corrective password outcome when the transaction fails before commit', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'The same rollback boundary is exercised once.');
  const { login, initial } = await openPasswordForm(page);
  const methods = passwordRequests(page);
  database(`
    CREATE FUNCTION browser_reject_password_change() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
        IF NEW.kind = 'password_changed' THEN RAISE EXCEPTION 'Injected audit failure'; END IF;
        RETURN NEW;
    END; $$;
    CREATE TRIGGER browser_reject_password_change BEFORE INSERT ON security_audit
    FOR EACH ROW EXECUTE FUNCTION browser_reject_password_change();
  `);
  try {
    const failure = page.waitForResponse('**/api/auth/password');
    await page.getByRole('button', { name: 'Изменить пароль' }).click();
    expect((await failure).status()).toBe(503);
    await expect(page.getByRole('heading', { name: 'Сервер недоступен' })).toBeFocused();
  } finally {
    database('DROP TRIGGER browser_reject_password_change ON security_audit; DROP FUNCTION browser_reject_password_change();');
  }
  await page.getByRole('button', { name: 'Повторить проверку' }).click();
  await expect(page.getByRole('heading', { name: 'Смена пароля' })).toBeFocused();
  await expect(page.getByRole('status')).toContainText('Не удалось подтвердить смену пароля.');
  await page.getByRole('button', { name: 'Выйти' }).click();
  await expect(page.getByRole('status')).toContainText('Попробуйте войти вручную с новым паролем.');
  await page.getByLabel('Имя пользователя').fill(login);
  await page.getByLabel('Пароль', { exact: true }).fill(initial);
  await page.getByRole('button', { name: 'Войти', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Смена пароля' })).toBeFocused();
  expect(methods).toEqual(['POST']);
});

test('corrective confirmed password outcome survives a failed read', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'The same follow-up read boundary is exercised once.');
  await openPasswordForm(page);
  const methods = passwordRequests(page);
  await page.route('**/api/auth/protected', (route) => route.abort(), { times: 1 });
  await page.getByRole('button', { name: 'Изменить пароль' }).click();
  await expect(page.getByRole('heading', { name: 'Сервер недоступен' })).toBeFocused();
  await expect(page.getByRole('status')).toHaveText('Пароль изменён.');
  await page.getByRole('button', { name: 'Повторить проверку' }).click();
  await expect(page.getByRole('heading', { name: 'Стартовый центр' })).toBeFocused();
  await expect(page.getByRole('status')).toHaveText('Пароль изменён.');
  expect(methods).toEqual(['POST']);
});

test('start center menu, history and voluntary password rotation', async ({ page, browser }, info) => {
  test.skip(info.project.name !== 'desktop', 'The same session rotation is exercised once.');
  const { initial, login, next } = await openPasswordForm(page, true);
  await page.getByRole('button', { name: 'Отмена' }).click();
  await expect(page).toHaveURL(/\/start$/);
  await expect(page.getByRole('heading', { name: 'Стартовый центр' })).toBeFocused();
  const userMenu = page.getByRole('button', { name: `Меню пользователя: ${login}` });
  const menuChange = page.locator('#user-actions').getByRole('button', { name: 'Изменить пароль' });
  await userMenu.focus();
  await page.keyboard.press('Enter');
  await expect(menuChange).toBeFocused();
  await expect(page.getByText('Локальная учётная запись')).toBeVisible();
  await page.screenshot({ path: info.outputPath('start-center-user-menu.png') });
  await page.keyboard.press('Escape');
  await expect(userMenu).toBeFocused();
  await expect(userMenu).toHaveAttribute('aria-expanded', 'false');
  await userMenu.click();
  await page.getByRole('heading', { name: 'Учётная запись', exact: true }).click();
  await expect(userMenu).toHaveAttribute('aria-expanded', 'false');
  await userMenu.click();
  await menuChange.click();
  await expect(page).toHaveURL(/\/password$/);
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Стартовый центр' })).toBeFocused();
  await page.goForward();
  await expect(page.getByRole('heading', { name: 'Смена пароля' })).toBeFocused();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Отмена' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Стартовый центр' })).toBeVisible();
  await page.getByLabel('Текущий пароль').fill('incorrect temporary test phrase');
  await page.getByLabel('Новый пароль', { exact: true }).fill(next);
  await page.getByLabel('Подтверждение пароля').fill(next);
  await page.getByRole('button', { name: 'Изменить пароль', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText('Текущий пароль указан неверно.');
  const other = await browser.newContext();
  try {
    const origin = new URL(page.url()).origin;
    const loginResponse = await other.request.post(origin + '/api/auth/login', {
      headers: { Origin: origin, 'X-NetMap-CSRF': '1' }, data: { login, password: initial },
    });
    expect(loginResponse.ok()).toBe(true);
    await page.getByLabel('Текущий пароль').fill(initial);
    await page.getByRole('button', { name: 'Изменить пароль', exact: true }).click();
    await expect(page.getByRole('status')).toHaveText('Пароль изменён.');
    await expect(page).toHaveURL(/\/start$/);
    expect((await (await other.request.get(origin + '/api/auth/session')).json()).state).toBe('anonymous');
  } finally { await other.close(); }
  await userMenu.click();
  await page.getByRole('button', { name: 'Выйти' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Вход', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Стартовый центр' })).toHaveCount(0);
  await page.goto('/password');
  await expect(page).toHaveURL(/\/login$/);
});
