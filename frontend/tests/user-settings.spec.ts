import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';

const endpoint = '**/api/auth/settings';
const topLocale = (page: Page) => page.locator('.preferences select').nth(0);
const topTheme = (page: Page) => page.locator('.preferences select').nth(1);
const rowLocale = (page: Page) => page.locator('[id="setting-ui.locale"]');
const rowTheme = (page: Page) => page.locator('[id="setting-ui.theme"]');
const settled = (page: Page) => expect(page.getByText(/Сохраняем личные настройки|Saving personal settings/)).toHaveCount(0);

function provision(restricted = false) {
  const project = process.env.NETMAP_TEST_PROJECT;
  const envFile = process.env.NETMAP_TEST_ENV_FILE;
  if (!project?.match(/^netmap-r01-(03a-browser-|ux-01$)/) || !envFile) {
    throw new Error('Supply an isolated settings verification project.');
  }
  const login = 'appearance-' + randomUUID();
  const password = 'Temporary-' + randomUUID();
  const script = [
    'import sys',
    'from uuid import uuid4',
    'from sqlalchemy.orm import Session',
    'from app.database import make_auth_engine',
    'from app.auth_models import LocalUser, PersonalGroup, AppRoleAssignment, ADMIN_ROLE_ID',
    'from app.auth_service import password_hash',
    'with Session(make_auth_engine()) as db, db.begin():',
    '    assert db.bind.url.database == "netmap_auth_test"',
    '    user, group = uuid4(), uuid4()',
    '    db.add(LocalUser(id=user, login=sys.argv[1], password_hash=password_hash(sys.argv[2]),',
    '                     enabled=True, must_change_password=sys.argv[3] == "true"))',
    '    db.flush()',
    '    db.add(PersonalGroup(id=group, member_id=user))',
    '    db.flush()',
    '    db.add(AppRoleAssignment(group_id=group, role_id=ADMIN_ROLE_ID))',
  ].join('\n');
  execFileSync('docker', ['compose', '--env-file', envFile, '-p', project, 'exec', '-T',
    'backend', 'python', '-c', script, login, password, String(restricted)], { stdio: 'pipe' });
  return { login, password, restricted };
}

async function signIn(page: Page, user: { login: string; password: string; restricted?: boolean }) {
  await page.getByLabel(/Имя пользователя|Username/).fill(user.login);
  await page.locator('#password').fill(user.password);
  await page.getByRole('button', { name: /^(Войти|Sign in)$/ }).click();
  await expect(page).toHaveURL(user.restricted ? /\/password$/ : /\/start$/);
}

async function signOut(page: Page) {
  await page.getByRole('button', { name: /Меню пользователя|User menu/ }).click();
  await page.getByRole('button', { name: /^(Выйти|Sign out)$/ }).click();
  await expect(page).toHaveURL(/\/login$/);
}

test('appearance surface, local and server preferences, reload, search and reset', async ({ page, browser }, info) => {
  const user = provision(true);
  const replacement = 'Replacement-' + randomUUID();
  await page.goto('/settings');
  await expect(page).toHaveURL(/\/login$/);
  await topLocale(page).selectOption('en');
  await topTheme(page).selectOption('dark');
  await signIn(page, user);
  await expect(page).toHaveURL(/\/password$/);
  await expect(topLocale(page)).toHaveValue('en');
  await expect(topTheme(page)).toHaveValue('dark');
  await page.locator('#current').fill(user.password);
  await page.locator('#replacement').fill(replacement);
  await page.locator('#confirmation').fill(replacement);
  await page.getByRole('button', { name: 'Change password', exact: true }).click();
  await expect(page).toHaveURL(/\/start$/);
  await expect(topLocale(page)).toHaveCount(0);
  await expect(topTheme(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Настройки', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Настройки', exact: true })).toBeFocused();
  await expect(page.locator('#page-title')).toHaveCSS('clip-path', 'inset(50%)');
  await page.keyboard.press('Tab');
  const search = page.getByRole('searchbox', { name: 'Поиск настроек' });
  await expect(search).toBeFocused();
  await expect(search).toHaveCSS('outline-width', '2px');
  await expect(rowLocale(page)).toHaveValue('ru');
  await expect(rowTheme(page)).toHaveValue('system');
  await expect(page.getByText('Источник — по умолчанию')).toHaveCount(2);
  await search.fill('навигации');
  await expect(rowLocale(page)).toBeVisible();
  await expect(rowTheme(page)).toHaveCount(0);
  await search.fill('несуществующий');
  await expect(page.getByText('Подходящих настроек нет.')).toBeVisible();
  await search.clear();
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'light');
  await page.screenshot({ path: info.outputPath('settings-ru-light.png') });

  await rowTheme(page).selectOption('dark');
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'dark');
  await rowLocale(page).selectOption('en');
  await expect(rowLocale(page)).toHaveValue('en');
  await expect(page.getByRole('heading', { name: 'Appearance' })).toBeVisible();
  await settled(page);
  await expect(page.getByText('Source: personal preference')).toHaveCount(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(rowTheme(page)).toHaveCSS('min-height', '26px');
  await page.screenshot({ path: info.outputPath('settings-en-dark.png') });
  await page.goBack();
  await expect(page).toHaveURL(/\/start$/);
  await page.goForward();
  await expect(page).toHaveURL(/\/settings$/);
  await page.reload();
  await expect(rowTheme(page)).toHaveValue('dark');
  await expect(rowLocale(page)).toHaveValue('en');

  if (info.project.name === 'desktop') {
    const separate = await browser.newContext({ baseURL: new URL(page.url()).origin });
    try {
      const peer = await separate.newPage();
      await peer.goto('/login');
      await signIn(peer, { login: user.login, password: replacement });
      await peer.getByRole('button', { name: 'Settings', exact: true }).click();
      await expect(rowTheme(peer)).toHaveValue('dark');
      await expect(rowLocale(peer)).toHaveValue('en');
      await peer.goto('/settings');
      await expect(rowLocale(peer)).toHaveValue('en');
    } finally { await separate.close(); }
  }

  await page.getByRole('button', { name: 'Reset Theme', exact: true }).click();
  await expect(rowTheme(page)).toHaveValue('system');
  await settled(page);
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'dark');
  await page.getByRole('button', { name: 'Reset category' }).click();
  await expect(rowLocale(page)).toHaveValue('ru');
  await settled(page);
  await expect(page.getByText('Источник — по умолчанию')).toHaveCount(2);
  await signOut(page);
  await expect(topLocale(page)).toHaveValue('en');
  await expect(topTheme(page)).toHaveValue('dark');
  await signIn(page, { login: user.login, password: replacement });
  await page.getByRole('button', { name: 'Настройки', exact: true }).click();
  await expect(rowLocale(page)).toHaveValue('ru');
  await expect(rowTheme(page)).toHaveValue('system');
});

test('ordered edits, read retry, conflict, confirmed rejection and lost commit response', async ({ page, browser }, info) => {
  test.skip(info.project.name !== 'desktop');
  const user = provision();
  await page.goto('/login');
  await topTheme(page).selectOption('dark');
  await page.route(endpoint, (route) => route.abort(), { times: 1 });
  await signIn(page, user);
  await expect(page.getByText('Не удалось прочитать личные настройки.')).toBeVisible();
  await expect(topTheme(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Настройки', exact: true }).click();
  await page.getByRole('button', { name: 'Прочитать настройки повторно' }).click();
  await expect(rowTheme(page)).toHaveValue('system');

  const sent: string[] = [];
  await page.route(endpoint, async (route) => {
    if (route.request().method() === 'GET') return route.continue();
    const change = route.request().postDataJSON();
    sent.push(change.value);
    const response = await route.fetch();
    expect(response.ok()).toBe(true);
    if (sent.length === 1) {
      await rowTheme(page).selectOption('dark');
      await page.getByRole('button', { name: 'Закрыть настройки' }).click();
      await expect(page.getByRole('tablist')).toHaveCount(0);
    }
    await route.fulfill({ response });
  });
  await rowTheme(page).selectOption('light');
  await expect.poll(() => sent).toEqual(['light', 'dark']);
  await settled(page);
  await page.getByRole('button', { name: 'Настройки', exact: true }).click();
  await expect(rowTheme(page)).toHaveValue('dark');
  expect(sent).toEqual(['light', 'dark']);
  await page.unroute(endpoint);

  const separate = await browser.newContext({ baseURL: new URL(page.url()).origin });
  try {
    const peer = await separate.newPage();
    await peer.goto('/login');
    await signIn(peer, user);
    await peer.getByRole('button', { name: 'Настройки', exact: true }).click();
    await expect(rowTheme(peer)).toHaveValue('dark');
    const updated = peer.waitForResponse((response) =>
      response.url().endsWith('/api/auth/settings') && response.request().method() === 'POST');
    await rowTheme(peer).selectOption('light');
    expect((await updated).ok()).toBe(true);
    await settled(peer);
    await rowTheme(page).selectOption('system');
    await expect(page.getByRole('alert')).toContainText('Настройки изменились в другой сессии');
    await expect(rowTheme(page)).toHaveValue('light');
  } finally { await separate.close(); }

  await page.route(endpoint, (route) => route.fulfill({
    status: 422, json: { code: 'invalid_setting_value' },
  }), { times: 1 });
  await rowTheme(page).selectOption('dark');
  await expect(page.getByRole('alert')).toContainText('Сервер отклонил изменение');
  await expect(rowTheme(page)).toHaveValue('light');
  const methods: string[] = [];
  await page.route(endpoint, async (route) => {
    methods.push(route.request().method());
    if (methods.at(-1) === 'GET') return route.continue();
    const committed = await route.fetch();
    expect(committed.ok()).toBe(true);
    await route.abort();
  });
  await rowTheme(page).selectOption('dark');
  await expect(page.getByRole('alert')).toContainText('Результат сохранения неизвестен');
  await expect(rowTheme(page)).toBeEnabled();
  await expect(rowTheme(page)).toHaveValue('dark');
  expect(methods).toEqual(['POST', 'GET']);
});

test('a late response cannot affect the next account in the same browser', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop');
  const first = provision();
  const second = provision();
  await page.goto('/login');
  await signIn(page, first);
  await page.getByRole('button', { name: 'Настройки', exact: true }).click();
  await expect(rowTheme(page)).toBeEnabled();

  const arrived = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const delivered = Promise.withResolvers<void>();
  await page.route(endpoint, async (route) => {
    if (route.request().method() === 'GET') return route.continue();
    const response = await route.fetch();
    expect(response.ok()).toBe(true);
    arrived.resolve();
    await release.promise;
    await route.fulfill({ response });
    delivered.resolve();
  });
  await rowTheme(page).selectOption('dark');
  await arrived.promise;
  await signOut(page);
  await signIn(page, second);
  await expect(page.getByRole('tablist')).toHaveCount(0);
  release.resolve();
  await delivered.promise;
  await expect(page.getByRole('tablist')).toHaveCount(0);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'system');
  await page.goto('/settings');
  await expect(rowTheme(page)).toHaveValue('system');
  await expect(page.getByText('Источник — по умолчанию')).toHaveCount(2);
});

test('route revalidation keeps the work surface and skips local history changes', async ({ page }, info) => {
  const user = provision();
  await page.goto('/login');
  await signIn(page, user);
  await page.getByRole('button', { name: 'Настройки', exact: true }).click();
  await rowTheme(page).selectOption('dark');
  await rowLocale(page).selectOption('en');
  await settled(page);
  await page.getByRole('button', { name: 'Close settings' }).click();
  await expect(page.getByRole('tablist')).toHaveCount(0);
  const header = await page.locator('header').elementHandle();
  const bar = await page.locator('footer').boundingBox();
  const loads: string[] = [];
  let checks = 0;
  page.on('request', (request) => {
    if (request.isNavigationRequest()) loads.push(request.url());
    if (request.url().endsWith('/api/auth/session')) checks++;
  });

  await page.getByRole('link', { name: 'NetMap' }).click();
  const waiting = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  await page.route('**/api/auth/protected', async (route) => {
    waiting.resolve();
    await release.promise;
    await route.continue();
  }, { times: 1 });
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await waiting.promise;
  try {
    await expect(page.getByRole('heading', { name: 'Start center' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toHaveCount(0);
    await expect(page.getByText(/Checking your session|Проверяем сессию/)).toHaveCount(0);
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(topTheme(page)).toHaveCount(0);
    expect(await header?.evaluate((node) => node.isConnected)).toBe(true);
    expect(await page.locator('footer').boundingBox()).toEqual(bar);
    await page.screenshot({ path: info.outputPath('navigation-awaiting-access.png') });
  } finally { release.resolve(); }

  await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeFocused();
  await expect(rowTheme(page)).toHaveValue('dark');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Settings' })).toHaveCount(1);
  await page.getByRole('link', { name: 'Appearance' }).click();
  await expect(page).toHaveURL(/#appearance$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/settings$/);
  await page.goForward();
  await expect(page).toHaveURL(/#appearance$/);
  expect(checks).toBe(1);
  expect(loads).toEqual([]);

  await page.goBack();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Start center' })).toBeFocused();
  await page.goForward();
  await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeFocused();
  expect(checks).toBe(3);

  const attempted = Promise.withResolvers<void>();
  const deny = Promise.withResolvers<void>();
  await page.route('**/api/auth/protected', async (route) => {
    attempted.resolve();
    await deny.promise;
    await route.fulfill({ status: 403, json: { code: 'access_denied' } });
  }, { times: 1 });
  await page.getByRole('link', { name: 'NetMap' }).click();
  await attempted.promise;
  try {
    await expect(rowTheme(page)).toHaveValue('dark');
    await expect(rowTheme(page)).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Reset category' })).toBeDisabled();
  } finally { deny.resolve(); }
  await expect(page.getByRole('heading', { name: 'Вход', exact: true })).toBeFocused();
  await expect(page.getByRole('alert')).toHaveText('Доступ запрещён.');
  await expect(rowTheme(page)).toHaveCount(0);
  await expect(topTheme(page)).toHaveValue('system');
  expect(loads).toEqual([]);
});

test('Windows activates and closes the same settings tab', async ({ page }) => {
  await page.goto('/login');
  await signIn(page, provision());
  const windows = page.getByRole('button', { name: 'Окна' });
  await expect(page.getByRole('tablist')).toHaveCount(0);
  await windows.press('Enter');
  await expect(page.getByText('Нет открытых вкладок')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(windows).toBeFocused();
  await expect(windows).toHaveAttribute('aria-expanded', 'false');

  await page.getByRole('button', { name: 'Настройки', exact: true }).click();
  const search = page.getByRole('searchbox');
  await search.fill('навигации');
  await page.getByRole('link', { name: 'NetMap' }).click();
  const tab = page.getByRole('tab', { name: 'Настройки' });
  await expect(tab).toHaveAttribute('aria-selected', 'false');
  await windows.press('Enter');
  const activate = page.locator('#window-actions').getByRole('button', { name: 'Настройки', exact: true });
  await expect(activate).toBeFocused();
  await activate.press('Enter');
  await expect(tab).toHaveAttribute('aria-selected', 'true');
  await expect(search).toHaveValue('навигации');
  await windows.click();
  await page.locator('#window-actions').getByRole('button', { name: 'Закрыть настройки' }).click();
  await expect(page.getByRole('heading', { name: 'Стартовый центр' })).toBeFocused();
  await expect(page.getByRole('tablist')).toHaveCount(0);
  await expect(page.getByRole('tabpanel')).toHaveCount(0);
});
