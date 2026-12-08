import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

function resetInitialAdministrator() {
  const project = process.env.NETMAP_TEST_PROJECT;
  const envFile = process.env.NETMAP_TEST_ENV_FILE;
  if (!project || !/^netmap-r01-(?:0[4567]|07-ux)-browser$/.test(project) || !envFile) {
    throw new Error('Supply an isolated administration browser project.');
  }
  const compose = (...args: string[]) => execFileSync(
    'docker', ['compose', '--env-file', envFile, '-p', project, 'exec', '-T', 'backend', 'python', '-m', 'app.auth_admin', ...args],
    { cwd: resolve(process.cwd(), '..'), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  ).trim();
  const id = compose('prepare-reset');
  expect(compose('reset-admin-password', id)).toBe('applied');
}

test('Workspace lifecycle preserves drafts, open tabs and access across sessions', async ({
  page, browser, baseURL,
}, info) => {
  test.setTimeout(60_000);
  if (info.project.name === 'desktop') await page.setViewportSize({ width: 1440, height: 1000 });
  await signInAsAdministrator(page);
  await page.locator('[id="setting-ui.theme"]').selectOption('light');
  const suffix = randomUUID().slice(0, 8);
  const name = 'Lifecycle ' + suffix;
  const login = 'lifecycle-' + suffix;
  const initial = 'isolated-initial-' + randomUUID();
  const api = '/api/auth/workspaces';
  const identity = await (await page.request.get('/api/auth/protected')).json();
  const headers = { origin: baseURL!, 'X-NetMap-CSRF': '1', 'X-NetMap-Settings-Context': identity.settings_context };
  async function post(url: string, data: object) {
    const response = await page.request.post(url, {
      headers, data: { ...data, operation_id: randomUUID(), confirmed: true },
    });
    expect(response.ok()).toBe(true);
    return response.json();
  }
  const admin = '/api/auth/administration';
  const user = await post(admin, { action: 'create_user', login, initial_password: initial });
  expect(await post(admin, { action: 'set_app_access', group_id: user.group_id, granted: true }))
    .toMatchObject({ status: 'applied' });
  const { workspace_id: workspace } = await post(api, { action: 'create', metadata: { name } });
  expect(await post(api + '/' + workspace + '/access', {
    group_id: user.group_id, expected_revision: null, role: 'editor',
  })).toEqual({ status: 'applied' });
  const map = '/workspaces/' + workspace + '/map';
  const context = await browser.newContext({ baseURL, viewport: page.viewportSize() });
  const member = await context.newPage();

  try {
    await member.goto('/start');
    await signIn(member, login, initial);
    await replacePassword(member, initial, 'isolated-password-' + randomUUID());
    await member.getByRole('button', { name: 'Настройки', exact: true }).click();
    await member.locator('[id="setting-ui.theme"]').selectOption('dark');
    await expect(member.locator('html')).toHaveAttribute('data-theme', 'dark');
    await member.locator('[id="setting-ui.locale"]').selectOption('en');
    await expect(member.getByRole('button', { name: 'Networks', exact: true })).toBeVisible();
    await member.goto(map);
    await expect(member.locator('.workspace-role')).toHaveText('Role · Editor · Active');

    await page.goto(map);
    await page.getByRole('button', { name: 'Свойства сети', exact: true }).click();
    const properties = page.getByRole('tabpanel', { name: 'Свойства сети' });
    const draft = properties.getByLabel('Описание (необязательно)');
    await draft.fill('Допустимый черновик');
    const archive = properties.getByRole('button', { name: 'Архивировать', exact: true });
    const archiveDialog = page.getByRole('dialog', { name: 'Архивирование сети', exact: true });
    const archiveCancel = archiveDialog.getByRole('button', { name: 'Отмена', exact: true });
    const archiveConfirm = archiveDialog.getByRole('button', { name: 'Архивировать', exact: true });
    let writes = 0;
    await page.route('**' + api, async (route) => {
      writes++;
      expect((await route.fetch()).ok()).toBe(true);
      await route.abort();
    });
    await archive.press('Enter');
    await expect(archiveDialog).toHaveAccessibleDescription(/Lifecycle .*Инженерная запись будет запрещена/);
    await expect(archiveDialog.getByText(name, { exact: true })).toBeVisible();
    await expect(archiveCancel).toBeFocused();
    await draft.evaluate((input) => input.focus());
    await expect(archiveCancel).toBeFocused();
    await archiveCancel.press('Tab');
    await expect(archiveConfirm).toBeFocused();
    await archiveConfirm.press('Shift+Tab');
    await expect(archiveCancel).toBeFocused();
    await page.screenshot({ path: info.outputPath('lifecycle-archive-ru-light.png') });
    await archiveCancel.press('Escape');
    await expect(archiveDialog).toHaveCount(0);
    await expect(archive).toBeFocused();
    await expect(draft).toHaveValue('Допустимый черновик');
    expect(writes).toBe(0);

    const mapRead = '**' + api + '/' + workspace + '/system-map';
    await page.route(mapRead, (route) => route.fulfill({ status: 503, json: { code: 'unavailable' } }));
    const receipt = page.waitForResponse((response) =>
      response.url().includes(api + '/operations/') && response.ok());
    await archive.press('Enter');
    await archiveCancel.press('Tab');
    await archiveConfirm.press('Enter');
    expect(await (await receipt).json()).toMatchObject({ status: 'applied', action: 'archive' });
    await expect(page.getByText('Изменение сети применено. Не удалось обновить данные.')).toBeVisible();
    await page.unroute(mapRead);
    await page.getByRole('button', { name: 'Повторить чтение' }).click();
    await expect(page.locator('.workspace-role')).toHaveText('Роль · Владелец · Архивная');
    await page.unroute('**' + api);
    expect(writes).toBe(1);
    await expect(draft).toHaveValue('Допустимый черновик');
    await expect(page.getByRole('tab', { name: 'Общая карта' })).toBeVisible();
    await expect(properties.getByRole('button', { name: 'Разархивировать' })).toBeVisible();
    await page.screenshot({ path: info.outputPath('archived-properties-ru-light.png') });

    await member.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(member.locator('.workspace-role')).toHaveText('Role · Editor · Archived');
    await expect(member.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(member).toHaveURL(map);
    await member.getByRole('button', { name: 'Network properties', exact: true }).click();
    const memberProperties = member.getByRole('tabpanel', { name: 'Network properties' });
    await expect(memberProperties.getByText('Status · Archived')).toBeVisible();
    await expect(memberProperties.getByRole('button', { name: 'Unarchive' })).toHaveCount(0);
    await member.screenshot({ path: info.outputPath('archived-properties-en-dark.png') });

    await page.getByRole('button', { name: 'Сети', exact: true }).click();
    const search = page.getByRole('searchbox', { name: 'Поиск сети по названию' });
    const filter = page.getByRole('combobox', { name: 'Состояние' });
    const row = page.locator(`tr[data-workspace-id="${workspace}"]`);
    await search.fill(name);
    await expect(filter).toHaveValue('active');
    await expect(row).toHaveCount(0);
    await filter.selectOption('archived');
    await expect(row.getByRole('cell', { name: 'Архивная' })).toBeVisible();
    await page.screenshot({ path: info.outputPath('archived-directory.png') });
    await row.getByRole('button', { name: 'Изменить свойства' }).click();
    const editor = page.getByRole('dialog');
    const description = editor.getByLabel('Описание (необязательно)');
    await description.fill('Черновик в списке');
    const restore = editor.locator('.workspace-lifecycle > button');
    const restoreDialog = page.getByRole('dialog', { name: 'Разархивирование сети', exact: true });
    const restoreCancel = restoreDialog.getByRole('button', { name: 'Отмена', exact: true });
    const restoreConfirm = restoreDialog.getByRole('button', { name: 'Разархивировать', exact: true });
    await restore.click();
    await expect(restoreDialog).toHaveAccessibleDescription(/Lifecycle .*Инженерная запись снова будет доступна/);
    await expect(restoreCancel).toBeFocused();
    await description.evaluate((input) => input.focus());
    await expect(restoreCancel).toBeFocused();
    await page.screenshot({ path: info.outputPath('lifecycle-restore-nested-ru-light.png') });
    await restoreCancel.press('Escape');
    await expect(restoreDialog).toHaveCount(0);
    await expect(restore).toBeFocused();
    await expect(description).toHaveValue('Черновик в списке');

    const effective = '**' + api + '/effective?*';
    await page.route(effective, (route) => route.fulfill({ status: 503, json: { code: 'unavailable' } }));
    await restore.click();
    const frozen = await (await page.request.get(api + '/' + workspace, { headers })).json();
    for (const action of ['restore', 'archive']) {
      const current = await (await page.request.get(api + '/' + workspace, { headers })).json();
      expect(await post(api, { action, workspace_id: workspace, expected_lifecycle_revision: current.lifecycle_revision }))
        .toMatchObject({ status: 'applied' });
    }
    const submitted = page.waitForRequest((request) => request.method() === 'POST' && request.url().endsWith(api));
    await restoreConfirm.click();
    expect((await submitted).postDataJSON()).toMatchObject({
      action: 'restore', workspace_id: workspace, expected_lifecycle_revision: frozen.lifecycle_revision,
    });
    await expect(editor.getByText('Состояние сети уже изменилось.', { exact: false })).toBeVisible();
    await expect(editor.getByRole('button', { name: 'Разархивировать' })).toBeEnabled();
    await expect(description).toHaveValue('Черновик в списке');
    await page.unroute(effective);
    await restore.click();
    for (const action of ['restore', 'archive']) {
      const current = await (await page.request.get(api + '/' + workspace, { headers })).json();
      expect(await post(api, { action, workspace_id: workspace, expected_lifecycle_revision: current.lifecycle_revision }))
        .toMatchObject({ status: 'applied' });
    }
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(restoreDialog.getByRole('status')).toContainText('Состояние сети уже изменилось.');
    await expect(restoreConfirm).toBeDisabled();
    await restoreCancel.click();
    await expect(restore).toBeFocused();
    await expect(description).toHaveValue('Черновик в списке');

    await restore.click();
    await restoreConfirm.click();
    await expect(editor.getByRole('button', { name: 'Архивировать' })).toBeEnabled();
    await expect(description).toHaveValue('Черновик в списке');
    page.once('dialog', (dialog) => dialog.accept());
    await description.press('Escape');
    await expect(search).toBeFocused();
    await expect(row).toHaveCount(0);
    await filter.selectOption('all');
    await expect(row.getByRole('cell', { name: 'Активная' })).toBeVisible();
    await row.getByRole('button', { name: 'Открыть' }).click();
    await expect(page.locator('.workspace-role')).toHaveText('Роль · Владелец · Активная');
    await expect(draft).toHaveValue('Допустимый черновик');
    await member.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(member.locator('.workspace-role')).toHaveText('Role · Editor · Active');
    await expect(member).toHaveURL('/workspaces/' + workspace + '/properties');
  } finally {
    await context.close();
  }
});

for (const batchFirst of [true, false]) {
  test(`Workspace lifecycle orders directory reads when the ${batchFirst ? 'batch' : 'refresh'} arrives first`, async ({
    page, browser, baseURL,
  }) => {
    await signInAsAdministrator(page);
    const suffix = randomUUID().slice(0, 8);
    const name = 'Lifecycle race ' + suffix;
    const login = 'lifecycle-race-' + suffix;
    const initial = 'isolated-initial-' + randomUUID();
    const api = '/api/auth/workspaces';
    const admin = '/api/auth/administration';
    const otherContext = await browser.newContext({ baseURL });

    async function workspaceClient(actor: Page) {
      const { settings_context } = await (await actor.request.get('/api/auth/protected')).json();
      const headers = { origin: baseURL!, 'X-NetMap-CSRF': '1', 'X-NetMap-Settings-Context': settings_context };
      return {
        get: async (url: string) => {
          const response = await actor.request.get(url, { headers });
          expect(response.ok()).toBe(true);
          return response.json();
        },
        post: async (url: string, data: object) => {
          const response = await actor.request.post(url, {
            headers, data: { ...data, operation_id: randomUUID(), confirmed: true },
          });
          expect(response.ok()).toBe(true);
          const outcome = await response.json();
          expect(outcome.status).toBe('applied');
          return outcome;
        },
      };
    }

    const mapCaptured = Promise.withResolvers<void>();
    const batchCaptured = Promise.withResolvers<void>();
    const releaseMap = Promise.withResolvers<void>();
    const releaseBatch = Promise.withResolvers<void>();
    try {
      const owner = await workspaceClient(page);
      const user = await owner.post(admin, { action: 'create_user', login, initial_password: initial });
      await owner.post(admin, { action: 'set_app_access', group_id: user.group_id, granted: true });
      const { workspace_id: workspace } = await owner.post(api, { action: 'create', metadata: { name } });
      const path = api + '/' + workspace;
      await owner.post(path + '/access', { group_id: user.group_id, expected_revision: null, role: 'owner' });
      const other = await otherContext.newPage();
      await other.goto('/start');
      await signIn(other, login, initial);
      await replacePassword(other, initial, 'isolated-password-' + randomUUID());
      const secondOwner = await workspaceClient(other);

      await page.bringToFront();
      await page.getByRole('button', { name: 'Сети', exact: true }).click();
      const filter = page.getByRole('combobox', { name: 'Состояние' });
      await filter.selectOption('all');
      const search = page.getByRole('searchbox', { name: 'Поиск сети по названию' });
      await search.fill(name);
      const row = page.locator(`tr[data-workspace-id="${workspace}"]`);
      const edit = row.getByRole('button', { name: 'Изменить свойства' });
      await expect(edit).toBeVisible();
      await page.clock.install();
      await page.clock.pauseAt(new Date(Date.now() + 500));
      const firstBatch = page.waitForResponse((response) =>
        response.url().includes(api + '/effective?') && response.ok());
      await edit.click();
      await firstBatch;
      await expect(page.getByRole('tab', { name, exact: true })).toHaveCount(0);
      const editor = page.getByRole('dialog', { name: 'Изменить свойства' });
      const description = editor.getByLabel('Описание (необязательно)');
      await description.fill('Черновик во время гонки');
      const transition = editor.locator('.workspace-lifecycle > button');
      const lifecycle = editor.locator('.workspace-lifecycle');

      await page.route('**' + path + '/system-map', async (route) => {
        const response = await route.fetch();
        expect((await response.json()).workspace.active).toBe(false);
        mapCaptured.resolve();
        await releaseMap.promise;
        await route.fulfill({ response });
      });
      await transition.press('Enter');
      await page.getByRole('dialog', { name: 'Архивирование сети' })
        .getByRole('button', { name: 'Архивировать', exact: true }).click();
      await mapCaptured.promise;
      const archived = await secondOwner.get(path);
      expect(archived.active).toBe(false);
      await secondOwner.post(api, {
        action: 'restore', workspace_id: workspace, expected_lifecycle_revision: archived.lifecycle_revision,
      });

      const matchBatch = (url: URL) => url.pathname === api + '/effective' && url.searchParams.getAll('id').includes(workspace);
      await page.route(matchBatch,
        async (route) => {
          const response = await route.fetch();
          expect(await response.json()).toMatchObject([{ id: workspace, active: true, role: 'owner' }]);
          batchCaptured.resolve();
          await releaseBatch.promise;
          await route.fulfill({ response });
        });
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      await batchCaptured.promise;
      if (batchFirst) {
        const directoryReload = page.waitForRequest((request) => {
          const url = new URL(request.url());
          return url.pathname === api && url.searchParams.get('q') === name;
        });
        releaseBatch.resolve();
        await page.clock.resume();
        await directoryReload;
        releaseMap.resolve();
      } else {
        releaseMap.resolve();
        await expect(lifecycle).toContainText('Состояние · Архивная');
        await expect(transition).toBeEnabled();
        releaseBatch.resolve();
      }

      await expect(editor.getByText('Изменение сети применено.', { exact: true })).toBeVisible();
      await expect(transition).toBeEnabled();
      await expect(lifecycle).toContainText('Состояние · Активная');
      await page.unroute(matchBatch);
      await expect(transition).toHaveText('Архивировать');
      await expect(transition).toBeFocused();
      await expect(description).toHaveValue('Черновик во время гонки');
      await expect(page.getByRole('tab', { name, exact: true })).toHaveCount(0);
      page.once('dialog', (dialog) => dialog.accept());
      await transition.press('Escape');
      await expect(edit).toBeFocused();
      await expect(row.getByRole('cell', { name: 'Активная', exact: true })).toBeVisible();
      if (!batchFirst) await page.clock.resume();
      await filter.selectOption('archived');
      await expect(row).toHaveCount(0);
      await filter.selectOption('active');
      await expect(row.getByRole('cell', { name: 'Активная', exact: true })).toBeVisible();
      if (batchFirst) {
        await edit.click();
        await description.fill('Черновик после отзыва роли');
        await transition.click();
        const confirmation = page.getByRole('dialog', { name: 'Архивирование сети' });
        const assignments = await secondOwner.get(path + '/access') as {
          group: { id: string }; revision: string;
        }[];
        const previousOwner = assignments.find(({ group }) => group.id !== user.group_id)!;
        await secondOwner.post(path + '/access', {
          group_id: previousOwner.group.id, expected_revision: previousOwner.revision, role: 'reader',
        });
        await expect.poll(async () => {
          await page.evaluate(() => window.dispatchEvent(new Event('focus')));
          return confirmation.getByRole('status').textContent({ timeout: 500 }).catch(() => null);
        }).toBe('Изменять состояние сети может только владелец.');
        await expect(confirmation.getByRole('button', { name: 'Архивировать' })).toBeDisabled();
        await confirmation.getByRole('button', { name: 'Отмена' }).press('Escape');
        await expect(lifecycle.getByText('Состояние · Активная')).toBeFocused();
        await expect(description).toHaveValue('Черновик после отзыва роли');
        await expect(description).not.toBeEditable();
      }
    } finally {
      releaseMap.resolve();
      releaseBatch.resolve();
      await otherContext.close();
    }
  });
}

test('Workspace status remains readable and compact across themes', async ({ page, baseURL }, info) => {
  await signInAsAdministrator(page);
  const identity = await (await page.request.get('/api/auth/protected')).json();
  const headers = { origin: baseURL!, 'X-NetMap-CSRF': '1', 'X-NetMap-Settings-Context': identity.settings_context };
  const api = '/api/auth/workspaces';
  const suffix = randomUUID().slice(0, 8);
  const activeName = 'Active ' + suffix;
  const archivedName = 'Archived ' + suffix;
  async function post(data: object) {
    const response = await page.request.post(api, {
      headers, data: { ...data, operation_id: randomUUID(), confirmed: true },
    });
    expect(response.ok()).toBe(true);
    const outcome = await response.json();
    expect(outcome.status).toBe('applied');
    return outcome.workspace_id as string;
  }
  const active = await post({ action: 'create', metadata: { name: activeName } });
  const archived = await post({ action: 'create', metadata: { name: archivedName } });
  const { lifecycle_revision } = await (await page.request.get(api + '/' + archived, { headers })).json();
  await post({ action: 'archive', workspace_id: archived, expected_lifecycle_revision: lifecycle_revision });

  const theme = page.locator('[id="setting-ui.theme"]');
  await theme.selectOption('light');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.getByRole('button', { name: 'Сети', exact: true }).click();
  const filter = page.getByRole('combobox', { name: /^(Состояние|Status)$/ });
  await filter.selectOption('all');
  const search = page.getByRole('searchbox', { name: /^(Поиск сети по названию|Search networks by name)$/ });
  await search.fill(suffix);
  const activeRow = page.locator(`tr[data-workspace-id="${active}"]`);
  const archivedRow = page.locator(`tr[data-workspace-id="${archived}"]`);
  const activeStatus = activeRow.locator('.workspace-status');
  const archivedStatus = archivedRow.locator('.workspace-status');
  await expect(activeStatus).toHaveText('Активная');
  await expect(archivedStatus).toHaveText('Архивная');
  const rowHeights = async () => Promise.all([activeRow, archivedRow].map(async (row) => (await row.boundingBox())?.height));

  async function checkContrast() {
    const colors = await page.locator('tr[data-workspace-id] .workspace-status').evaluateAll((statuses, ids) => {
      function luminance(color: string) {
        const hex = color.slice(1);
        const channels = color.startsWith('#')
          ? (hex.length === 3 ? Array.from(hex, (channel) => channel.repeat(2)) : hex.match(/../g)!)
            .map((channel) => parseInt(channel, 16))
          : color.match(/\d+/g)!.slice(0, 3).map(Number);
        const linear = channels.map((channel) => {
          const value = channel / 255;
          return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
      }
      const root = getComputedStyle(document.documentElement);
      const backgrounds = ['--surface', '--canvas', '--over'].map((token) => root.getPropertyValue(token).trim());
      return statuses.filter((status) => ids.includes(status.closest('tr')!.dataset.workspaceId!)).map((status) => {
        const color = getComputedStyle(status).color;
        const foreground = luminance(color);
        const contrast = Math.min(...backgrounds.map((color) => {
          const background = luminance(color);
          return (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
        }));
        const bounds = status.getBoundingClientRect();
        const cell = status.closest('td')!.getBoundingClientRect();
        return {
          color, backgrounds, contrast, marker: getComputedStyle(status, '::before').backgroundColor,
          fits: bounds.left >= cell.left && bounds.right <= cell.right,
        };
      });
    }, [active, archived]);
    expect(colors).toHaveLength(2);
    for (const { color, backgrounds, contrast, marker, fits } of colors) {
      expect(contrast, `${color} on ${backgrounds.join(', ')}`).toBeGreaterThanOrEqual(4.5);
      expect(marker).toBe(color);
      expect(fits).toBe(true);
    }
    expect(colors[0].color).not.toBe(colors[1].color);
    return colors.map(({ color }) => color);
  }

  const light = await checkContrast();
  const lightHeights = await rowHeights();
  await page.screenshot({ path: info.outputPath('workspace-states-ru-light.png') });
  async function settings() {
    await page.getByRole('button', { name: /^(Настройки|Settings)$/ }).click();
  }
  async function networks() {
    await page.getByRole('button', { name: /^(Сети|Networks)$/ }).click();
    await expect(activeStatus).toBeVisible();
    await expect(archivedStatus).toBeVisible();
  }
  await settings();
  await theme.selectOption('dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await networks();
  expect(await rowHeights()).toEqual(lightHeights);
  const dark = await checkContrast();
  expect(dark).not.toEqual(light);
  await settings();
  await page.locator('[id="setting-ui.locale"]').selectOption('en');
  await expect(page.getByRole('button', { name: 'Networks', exact: true })).toBeVisible();
  await networks();
  await expect(activeStatus).toHaveText('Active');
  await expect(archivedStatus).toHaveText('Archived');
  await page.screenshot({ path: info.outputPath('workspace-states-en-dark.png') });
  await archivedRow.getByRole('button', { name: 'Edit properties' }).click();
  const editor = page.getByRole('dialog', { name: 'Edit properties' });
  await expect(editor.locator('.workspace-status')).toHaveText('Archived');
  const restore = editor.locator('.workspace-lifecycle > button');
  await restore.press('Enter');
  const confirmation = page.getByRole('dialog', { name: 'Unarchive network' });
  await expect(confirmation).toHaveAccessibleDescription(/Archived .*Editors and owners will be able/);
  const cancel = confirmation.getByRole('button', { name: 'Cancel' });
  await expect(cancel).toBeFocused();
  await page.screenshot({ path: info.outputPath('lifecycle-restore-nested-en-dark.png') });
  await cancel.click();
  await expect(restore).toBeFocused();
  await expect(editor.locator('.workspace-status')).toHaveText('Archived');
  await restore.press('Escape');
  await expect(editor).toHaveCount(0);

  await page.emulateMedia({ colorScheme: 'dark' });
  await settings();
  await theme.selectOption('system');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'system');
  await networks();
  expect(await checkContrast()).toEqual(dark);
  await page.emulateMedia({ colorScheme: 'light' });
  expect(await checkContrast()).toEqual(light);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(page.viewportSize()!.width);
});

test('Workspace access follows effective roles across independent browser sessions', async ({
  page, browser, baseURL,
}, info) => {
  if (!baseURL) throw new Error('Supply the isolated browser test origin.');
  if (info.project.name === 'desktop') await page.setViewportSize({ width: 1440, height: 1000 });
  test.setTimeout(60_000);
  const ownerLogin = await signInAsAdministrator(page);
  await page.locator('[id="setting-ui.theme"]').selectOption('light');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  const suffix = randomUUID().slice(0, 8);
  const login = 'access-' + suffix;
  const initial = 'isolated-initial-' + randomUUID();
  const password = 'isolated-password-' + randomUUID();
  const workspaceApi = '/api/auth/workspaces';

  async function api(actor: Page) {
    const identity = await (await actor.request.get('/api/auth/protected')).json();
    const headers = { origin: baseURL!, 'X-NetMap-CSRF': '1', 'X-NetMap-Settings-Context': identity.settings_context };
    return {
      get: async (path: string) => {
        const response = await actor.request.get(path, { headers });
        expect(response.ok()).toBe(true);
        return response.json();
      },
      post: async (path: string, data: object) => {
        const response = await actor.request.post(path, { headers, data: {
          ...data, operation_id: randomUUID(), confirmed: true,
        } });
        expect(response.ok()).toBe(true);
        return response.json();
      },
    };
  }
  const ownerApi = await api(page);
  const admin = (data: object) => ownerApi.post('/api/auth/administration', data);
  const user = await admin({ action: 'create_user', login, initial_password: initial });
  for (const action of ['set_app_access', 'set_workspace_create']) {
    expect(await admin({ action, group_id: user.group_id, granted: true })).toMatchObject({ status: 'applied' });
  }
  const sharedName = 'Общая сеть ' + suffix;
  const ownName = 'Личная сеть ' + suffix;
  const create = (client: typeof ownerApi, name: string) =>
    client.post(workspaceApi, { action: 'create', metadata: { name } });
  const { workspace_id: shared } = await create(ownerApi, sharedName);
  const access = workspaceApi + '/' + shared + '/access';
  const viewport = page.viewportSize();
  const context = await browser.newContext({ baseURL, viewport });
  const anotherContext = await browser.newContext({ baseURL, viewport });
  const member = await context.newPage();
  const another = await anotherContext.newPage();
  await member.clock.install();

  async function changeRole(role: 'owner' | 'editor' | 'reader' | null) {
    const rows = await ownerApi.get(access) as { group: { id: string }; revision: string }[];
    const revision = rows.find((row) => row.group.id === user.group_id)?.revision ?? null;
    expect(await ownerApi.post(access, { group_id: user.group_id, expected_revision: revision, role }))
      .toEqual({ status: 'applied' });
  }

  try {
    await page.goto('/workspaces/' + shared + '/map');
    await page.getByRole('button', { name: 'Доступ', exact: true }).click();
    await expect(page).toHaveURL(/\/access$/);
    const assign = page.getByRole('button', { name: 'Назначить роль' });
    await assign.click();
    const dialog = page.getByRole('dialog');
    const groups = dialog.getByRole('combobox', { name: 'Поиск группы по началу имени' });
    const options = dialog.getByRole('listbox');
    const rolePicker = dialog.getByRole('combobox', { name: 'Роль', exact: true });
    const applyRole = dialog.getByRole('button', { name: 'Применить' });
    const popup = dialog.locator('.search-combobox-popup');
    const progress = popup.locator('.search-combobox-progress');
    const geometry = () => Promise.all([dialog, groups, rolePicker, applyRole].map((item) => item.boundingBox()));
    await expect(groups).toBeFocused();
    await expect(options.getByRole('option').first()).toBeVisible();
    const initialGeometry = await geometry();
    await page.keyboard.press('Escape');
    await expect(groups).toHaveAttribute('aria-expanded', 'false');
    await expect(dialog).toBeVisible();
    expect(await geometry()).toEqual(initialGeometry);
    await dialog.getByRole('button', { name: 'Показать варианты' }).click();
    await expect(options).toBeVisible();
    expect(await geometry()).toEqual(initialGeometry);
    await rolePicker.focus();
    await expect(options).toBeHidden();
    expect(await geometry()).toEqual(initialGeometry);
    await dialog.getByRole('button', { name: 'Показать варианты' }).click();
    await dialog.getByRole('heading', { name: 'Назначить роль' }).click();
    await expect(options).toBeHidden();
    expect(await geometry()).toEqual(initialGeometry);
    await dialog.getByRole('button', { name: 'Показать варианты' }).click();
    await page.mouse.click(2, 2);
    await expect(options).toBeHidden();
    await expect(dialog).toBeVisible();
    expect(await geometry()).toEqual(initialGeometry);
    await dialog.getByRole('button', { name: 'Показать варианты' }).click();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(assign).toBeFocused();
    await assign.click();
    const groupPrefix = 'selector-' + suffix + '-';
    for (let index = 1; index <= 26; index++) {
      await admin({ action: 'create_group', name: groupPrefix + String(index).padStart(2, '0') });
    }
    const position = await geometry();
    await groups.fill(groupPrefix);
    await expect(options.getByRole('option', { name: new RegExp(groupPrefix) })).toHaveCount(25);
    await expect(dialog.getByRole('button', { name: 'Применить' })).toBeDisabled();
    await dialog.getByRole('button', { name: 'Показать ещё' }).click();
    await expect(options.getByRole('option')).toHaveCount(26);
    await expect(groups).toBeFocused();
    expect(await geometry()).toEqual(position);
    const popupBox = (await popup.boundingBox())!;
    const screen = page.viewportSize()!;
    expect(popupBox.x).toBeGreaterThanOrEqual(0);
    expect(popupBox.y).toBeGreaterThanOrEqual(0);
    expect(popupBox.x + popupBox.width).toBeLessThanOrEqual(screen.width);
    expect(popupBox.y + popupBox.height).toBeLessThanOrEqual(screen.height);
    await options.evaluate((element) => { element.scrollTop = element.scrollHeight; });
    expect(await options.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
    expect(await geometry()).toEqual(position);
    await options.evaluate((element) => { element.scrollTop = 0; });
    await page.screenshot({ path: info.outputPath('workspace-group-combobox-ru-light.png') });
    let capturedGroups!: () => void;
    let releaseGroups!: () => void;
    const capturedGroupPage = new Promise<void>((resolve) => { capturedGroups = resolve; });
    const groupPageRelease = new Promise<void>((resolve) => { releaseGroups = resolve; });
    await page.route('**/access/groups?q=' + groupPrefix + '01', async (route) => {
      const response = await route.fetch();
      capturedGroups();
      await groupPageRelease;
      await route.fulfill({ response });
    }, { times: 1 });
    try {
      await groups.pressSequentially('01', { delay: 32 });
      await expect(options.getByRole('option')).toHaveCount(26);
      await expect(options.getByRole('option').first()).toHaveAttribute('aria-disabled', 'true');
      await expect(progress).toHaveCount(0);
      expect(await geometry()).toEqual(position);
      await capturedGroupPage;
      await groups.press('ArrowDown');
      await groups.press('Enter');
      await expect(applyRole).toBeDisabled();
      await expect(options.getByRole('option')).toHaveCount(26);
      await expect(progress).toBeVisible();
      expect(await geometry()).toEqual(position);
      await page.screenshot({ path: info.outputPath('workspace-group-combobox-pending.png') });
      await groups.fill(groupPrefix + '02');
      await groups.fill(groupPrefix + 'absent');
      await expect(dialog.getByText('Нет доступных групп по этому запросу.')).toBeVisible();
    } finally { releaseGroups(); }
    await expect(options.getByRole('option')).toHaveCount(0);
    await expect(progress).toHaveCount(0);
    expect((await popup.boundingBox())!.height).toBeLessThan(popupBox.height);
    expect(await geometry()).toEqual(position);
    const clearGroups = dialog.getByRole('button', { name: 'Очистить поиск группы' });
    const toggleGroups = dialog.getByRole('button', { name: 'Скрыть варианты' });
    const clearBounds = (await clearGroups.boundingBox())!;
    const toggleBounds = (await toggleGroups.boundingBox())!;
    expect([clearBounds.width, clearBounds.height]).toEqual([toggleBounds.width, toggleBounds.height]);
    const neutral = await clearGroups.evaluate((button) => getComputedStyle(button).backgroundColor);
    await clearGroups.hover({ position: { x: 3, y: 3 } });
    const hover = await clearGroups.evaluate((button) => getComputedStyle(button).backgroundColor);
    expect(hover).not.toBe(neutral);
    await page.screenshot({ path: info.outputPath('workspace-combobox-clear-hover-ru-light.png') });
    await toggleGroups.hover({ position: { x: 3, y: 3 } });
    await expect(toggleGroups).toHaveCSS('background-color', hover);
    await clearGroups.hover({ position: { x: 3, y: 3 } });
    const unfiltered = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return url.pathname.endsWith('/access/groups') && url.searchParams.get('q') === '';
    });
    await page.mouse.down();
    try {
      await expect(clearGroups).not.toHaveCSS('background-color', hover);
      await expect(groups).toBeFocused();
    } finally { await page.mouse.up(); }
    expect((await unfiltered).ok()).toBe(true);
    await expect(groups).toHaveValue('');
    await expect(groups).toBeFocused();
    expect(await toggleGroups.boundingBox()).toEqual(toggleBounds);
    await expect(options.getByRole('option').first()).toBeVisible();
    expect(await geometry()).toEqual(position);
    await popup.evaluate((element) => {
      element.setAttribute('data-test-fast-progress', 'false');
      const observer = new MutationObserver(() => {
        if (element.querySelector('.search-combobox-progress')) {
          element.setAttribute('data-test-fast-progress', 'true');
        }
      });
      observer.observe(element, { childList: true, subtree: true });
    });
    await groups.fill(login);
    await expect(options.getByRole('option', { name: login + ' · Персональная' })).toBeEnabled();
    await expect(popup).toHaveAttribute('data-test-fast-progress', 'false');
    await groups.press('ArrowDown');
    await groups.press('Enter');
    await expect(groups).toHaveValue(login + ' · Персональная');
    await expect(options).toBeHidden();
    expect(await geometry()).toEqual(position);
    await expect(applyRole).toBeEnabled();
    await groups.press('Tab');
    await expect(clearGroups).toBeFocused();
    expect(await clearGroups.evaluate((button) => button.matches(':focus-visible'))).toBe(true);
    await clearGroups.press('Enter');
    await expect(groups).toBeFocused();
    await expect(groups).toHaveValue('');
    await expect(applyRole).toBeDisabled();
    expect(await geometry()).toEqual(position);
    await groups.fill(login);
    await expect(options.getByRole('option', { name: login + ' · Персональная' })).toBeEnabled();
    await groups.press('ArrowDown');
    await groups.press('Enter');
    await rolePicker.selectOption('owner');
    await page.screenshot({ path: info.outputPath('workspace-access-selector-ru.png') });
    let writes = 0;
    await page.route('**/api/auth/workspaces/*/access', async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      writes++;
      expect((await route.fetch()).ok()).toBe(true);
      await route.abort();
    });
    await dialog.getByRole('button', { name: 'Применить' }).click();
    await expect(page.getByText('Назначение обновлено.')).toBeVisible();
    expect(writes).toBe(1);
    await expect(page.getByRole('row', { name: new RegExp(login) })).toBeVisible();
    await page.unroute('**/api/auth/workspaces/*/access');
    let committed!: (id: string) => void;
    let releaseWrite!: () => void;
    const pending = new Promise<string>((resolve) => { committed = resolve; });
    const releaseResponse = new Promise<void>((resolve) => { releaseWrite = resolve; });
    await page.route('**/api/auth/workspaces/*/access', async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      writes++;
      const response = await route.fetch();
      expect(response.ok()).toBe(true);
      committed(route.request().postDataJSON().operation_id);
      await releaseResponse;
      await route.fulfill({ response });
    });
    const userRow = page.getByRole('row', { name: new RegExp(login) });
    await userRow.getByRole('button', { name: 'Изменить роль' }).click();
    await dialog.getByRole('combobox', { name: 'Роль', exact: true }).selectOption('reader');
    await dialog.getByRole('button', { name: 'Применить' }).click();
    const intent = await pending;
    const deliveredWrite = page.waitForResponse((response) =>
      response.url().endsWith('/access') && response.request().method() === 'POST');
    try {
      await page.getByRole('button', { name: 'Общая карта', exact: true }).click();
      await expect(page.getByRole('table', { name: 'Доступ' })).toHaveCount(0);
    } finally { releaseWrite(); }
    await deliveredWrite;
    const readReceipt = '**/api/auth/workspaces/*/access/operations/' + intent;
    await page.route(readReceipt, (route) => route.abort(), { times: 1 });
    await page.getByRole('button', { name: 'Доступ', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Проверить исход' })).toBeVisible();
    await page.reload();
    await expect(page.getByText('Назначение обновлено.')).toBeVisible();
    expect(writes).toBe(2);
    await page.unroute('**/api/auth/workspaces/*/access');
    await changeRole('owner');
    const search = page.getByRole('searchbox', { name: 'Поиск назначений' });
    await search.fill('absent');
    await expect(page.getByRole('columnheader', { name: 'Тип группы' })).toBeVisible();
    await expect(page.getByText('Нет назначений по этому запросу.')).toBeVisible();
    await expect(search).toBeFocused();
    await search.clear();
    await expect(page.getByRole('row', { name: new RegExp(login) })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: info.outputPath('workspace-access-ru.png') });

    await member.goto('/login');
    await signIn(member, login, initial);
    await replacePassword(member, initial, password);
    const memberApi = await api(member);
    const { workspace_id: own } = await create(memberApi, ownName);
    await member.goto('/workspaces/' + own + '/properties');
    const ownDraft = member.getByLabel('Название', { exact: true });
    await ownDraft.fill('Сохранённый черновик');
    await member.getByRole('button', { name: 'Сети', exact: true }).click();
    await member.getByRole('button', { name: sharedName, exact: true }).click();
    await member.getByRole('button', { name: 'Свойства сети', exact: true }).click();
    await member.getByLabel('Название', { exact: true }).fill('Черновик общей сети');

    await another.goto('/login');
    await signIn(another, login, password);
    await expect(another).toHaveURL(/\/start$/);
    await another.goto('/workspaces/' + shared + '/access');
    await expect(another.getByRole('tab', { name: 'Доступ', exact: true })).toBeVisible();
    await changeRole('editor');
    await member.bringToFront();
    await member.clock.fastForward(15_001);
    await expect(member.getByText('Роль · Редактор')).toBeVisible();
    await expect(member.getByLabel('Название', { exact: true }).first()).toHaveValue(sharedName);
    await expect(member.getByLabel('Название', { exact: true }).last()).toHaveValue('Черновик общей сети');
    await expect(member.getByRole('button', { name: 'Применить', exact: true })).toHaveCount(0);
    await another.bringToFront();
    await another.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(another.getByRole('tab', { name: 'Доступ', exact: true })).toHaveCount(0);
    await expect(another.getByText('Роль · Редактор')).toBeVisible();

    await member.bringToFront();
    let captured!: () => void;
    let release!: () => void;
    let delivered!: () => void;
    const snapshotCaptured = new Promise<void>((resolve) => { captured = resolve; });
    const releaseSnapshot = new Promise<void>((resolve) => { release = resolve; });
    const snapshotDelivered = new Promise<void>((resolve) => { delivered = resolve; });
    const effective = '**/api/auth/workspaces/effective?*';
    await member.route(effective, async (route) => {
      const snapshot = await route.fetch();
      captured();
      await releaseSnapshot;
      await route.fulfill({ response: snapshot });
      delivered();
    }, { times: 1 });
    await member.clock.fastForward(15_001);
    await snapshotCaptured;
    try {
      await changeRole('reader');
      await member.getByRole('tab', { name: ownName, exact: true }).click();
      await member.getByRole('tab', { name: sharedName, exact: true }).click();
      await expect(member.getByText('Роль · Читатель')).toBeVisible();
    } finally { release(); }
    await snapshotDelivered;
    await expect(member.getByText('Роль · Читатель')).toBeVisible();
    let temporaryFailure = false;
    await member.route(effective, async (route) => {
      await route.fulfill({ status: 503, json: { code: 'unavailable' } });
      temporaryFailure = true;
    }, { times: 1 });
    await expect.poll(async () => {
      await member.evaluate(() => window.dispatchEvent(new Event('focus')));
      return temporaryFailure;
    }).toBe(true);
    await expect(member.getByText('Роль · Читатель')).toBeVisible();
    await changeRole(null);
    await member.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(member.getByRole('tab', { name: sharedName, exact: true })).toHaveCount(0);
    await member.getByRole('tab', { name: ownName, exact: true }).click();
    await expect(ownDraft).toHaveValue('Сохранённый черновик');
    await another.bringToFront();
    await another.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(another).toHaveURL(/\/workspaces$/);

    await page.getByRole('button', { name: 'Настройки', exact: true }).click();
    await page.locator('[id="setting-ui.theme"]').selectOption('dark');
    await page.locator('[id="setting-ui.locale"]').selectOption('en');
    await page.getByRole('tab', { name: sharedName, exact: true }).click();
    await expect(page.getByRole('columnheader', { name: 'Group type' })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.screenshot({ path: info.outputPath('workspace-access-en-dark.png') });
    const assignInEnglish = page.getByRole('button', { name: 'Assign role' });
    await assignInEnglish.click();
    const groupsInEnglish = page.getByRole('combobox', { name: 'Find groups by name prefix' });
    await expect(groupsInEnglish).toBeFocused();
    await expect(dialog.getByRole('option').first()).toHaveText(/ · (Personal|Regular)$/);
    await groupsInEnglish.fill(login);
    const clearInEnglish = dialog.getByRole('button', { name: 'Clear group search' });
    const neutralInDark = await clearInEnglish.evaluate((button) => getComputedStyle(button).backgroundColor);
    await clearInEnglish.hover({ position: { x: 3, y: 3 } });
    await expect(clearInEnglish).not.toHaveCSS('background-color', neutralInDark);
    await groupsInEnglish.press('Tab');
    await expect(clearInEnglish).toBeFocused();
    await expect(clearInEnglish).toHaveCSS('outline-style', 'solid');
    await page.screenshot({ path: info.outputPath('workspace-combobox-clear-focus-en-dark.png') });
    await clearInEnglish.press('Space');
    await expect(groupsInEnglish).toHaveValue('');
    await expect(groupsInEnglish).toBeFocused();
    await page.screenshot({ path: info.outputPath('workspace-group-combobox-en-dark.png') });
    await groupsInEnglish.press('Escape');
    await groupsInEnglish.press('Escape');
    await expect(assignInEnglish).toBeFocused();
    await changeRole('owner');
    await member.bringToFront();
    await member.getByRole('button', { name: 'Сети', exact: true }).click();
    const memberFilter = member.getByRole('searchbox', { name: 'Поиск сети по названию' });
    await memberFilter.fill(sharedName);
    const sharedRow = member.getByRole('row', { name: new RegExp(sharedName) });
    const editShared = sharedRow.getByRole('button', { name: 'Изменить свойства' });
    await expect(editShared).toBeVisible();
    await sharedRow.getByRole('button', { name: 'Открыть' }).click();
    await expect(member.getByText('Роль · Владелец')).toBeVisible();
    await member.getByRole('button', { name: 'Сети', exact: true }).click();
    await expect(editShared).toBeVisible();
    const directoryRoute = '**/api/auth/workspaces?q=*';
    let capturedOwnerList!: () => void;
    let releaseOwnerList!: () => void;
    const ownerListCaptured = new Promise<void>((resolve) => { capturedOwnerList = resolve; });
    const ownerListRelease = new Promise<void>((resolve) => { releaseOwnerList = resolve; });
    let listReads = 0;
    await member.route(directoryRoute, async (route) => {
      listReads++;
      const response = await route.fetch();
      capturedOwnerList();
      await ownerListRelease;
      await route.fulfill({ response });
    });
    await memberFilter.fill(sharedName + ' ');
    await ownerListCaptured;
    try {
      await changeRole('reader');
      await member.clock.fastForward(15_001);
      await expect(editShared).toHaveCount(0);
      await expect(memberFilter).toBeFocused();
    } finally { releaseOwnerList(); }
    await expect(member.locator('.workspace-directory tbody')).toHaveAttribute('aria-busy', 'false');
    await expect(editShared).toHaveCount(0);
    await expect(memberFilter).toBeFocused();
    await expect(member.getByRole('columnheader', { name: 'Действия' })).toBeVisible();
    await member.screenshot({ path: info.outputPath('workspace-directory-reader-after-late-list.png') });
    await changeRole('owner');
    await member.clock.fastForward(15_001);
    await expect(editShared).toBeVisible();
    await editShared.focus();
    await changeRole(null);
    await member.clock.fastForward(15_001);
    await expect(sharedRow).toHaveCount(0);
    await expect(member.getByRole('tab', { name: sharedName, exact: true })).toHaveCount(0);
    await expect(member.getByRole('tab', { name: ownName, exact: true })).toBeVisible();
    await expect(memberFilter).toBeFocused();
    await expect(memberFilter).toHaveValue(sharedName + ' ');
    expect(listReads).toBe(1);
    await member.unroute(directoryRoute);
    await changeRole('owner');

    await another.goto('/workspaces');
    const filter = another.getByRole('searchbox', { name: 'Поиск сети по названию' });
    await filter.fill(sharedName);
    const editProperties = another.getByRole('row', { name: new RegExp(sharedName) })
      .getByRole('button', { name: 'Изменить свойства' });
    await expect(editProperties).toBeVisible();
    let releaseFilter!: () => void;
    const filterRelease = new Promise<void>((resolve) => { releaseFilter = resolve; });
    await another.route(directoryRoute, async (route) => {
      await filterRelease;
      await route.continue();
    }, { times: 1 });
    await filter.fill(sharedName + ' ');
    await editProperties.click();
    const properties = another.getByRole('dialog', { name: 'Изменить свойства' });
    const draft = properties.getByLabel('Название', { exact: true });
    await draft.fill('Черновик из списка');
    await expect(another.getByRole('tab', { name: sharedName, exact: true })).toHaveCount(0);
    const current = await ownerApi.get(workspaceApi + '/' + shared);
    await ownerApi.post(workspaceApi, { action: 'edit', workspace_id: shared,
      expected_revision: current.metadata_revision, metadata: { name: 'Смена имени ' + suffix } });
    releaseFilter();
    await expect(another.getByText('Нет доступных сетей по этому запросу.')).toBeVisible();
    await changeRole('reader');
    let directoryReadFailed = false;
    await another.route(effective, async (route) => {
      await route.fulfill({ status: 503, json: { code: 'unavailable' } });
      directoryReadFailed = true;
    }, { times: 1 });
    await expect.poll(async () => {
      await another.evaluate(() => window.dispatchEvent(new Event('focus')));
      return directoryReadFailed;
    }).toBe(true);
    await expect(draft).toHaveValue('Черновик из списка');
    await another.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(draft).not.toBeEditable();
    await expect(properties.getByRole('button', { name: 'Применить' })).toHaveCount(0);
    await another.screenshot({ path: info.outputPath('directory-draft-after-downgrade.png') });
    await changeRole(null);
    await another.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(properties).toHaveCount(0);
    await changeRole('owner');
    const ownerRow = page.getByRole('row').filter({ has: page.getByRole('rowheader', { name: ownerLogin, exact: true }) });
    await ownerRow.getByRole('button', { name: 'Revoke assignment' }).click();
    await page.getByRole('dialog', { name: 'Revoke assignment' }).getByRole('button', { name: 'Apply' }).click();
    await expect(page).toHaveURL(/\/workspaces$/);
    await expect(page.getByRole('tab', { name: new RegExp(suffix) })).toHaveCount(0);
    await another.clock.install();
    await another.goto('/workspaces/' + shared + '/map');
    await expect(another.getByText('Роль · Владелец')).toBeVisible();
    const cookie = (await anotherContext.cookies()).find(({ name }) => name === 'netmap_dev_session')!;
    const digest = createHash('sha256').update(cookie.value).digest('hex');
    const project = process.env.NETMAP_TEST_PROJECT;
    if (project !== 'netmap-r01-06-browser' && project !== 'netmap-r01-07-browser' &&
        project !== 'netmap-r01-07-ux-browser') {
      throw new Error('Supply an isolated Workspace browser project.');
    }
    const database = project === 'netmap-r01-06-browser' ? 'netmap_r0106' : 'netmap_r0107';
    execFileSync('docker', ['exec', project + '-db-1', 'psql', '-U', 'netmap', '-d', database, '-c',
      "UPDATE local_sessions SET last_seen_at = now() - interval '61 minute' WHERE token_hash = decode('" + digest + "','hex')"]);
    await another.clock.fastForward(15_001);
    await expect(another).toHaveURL(/\/login$/);
    await expect(another.getByRole('tablist', { name: 'Рабочие контексты' })).toHaveCount(0);
  } finally {
    await context.close();
    await anotherContext.close();
  }
});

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

async function signInAsAdministrator(page: Page, password = 'changed-owner-password-' + randomUUID()) {
  const owner = process.env.NETMAP_TEST_ADMIN_LOGIN;
  const initial = process.env.NETMAP_TEST_ADMIN_PASSWORD;
  if (!owner || !initial) throw new Error('Supply isolated browser test credentials.');
  resetInitialAdministrator();
  await page.goto('/start');
  await signIn(page, owner, initial);
  await replacePassword(page, initial, password);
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
  const blockedLogin = 'fn063-blocked-' + suffix;
  const groupName = 'Группа ' + suffix;
  const localInitial = 'temporary-local-password-' + randomUUID();
  await page.locator('[id="setting-ui.theme"]').selectOption('light');
  await expectGlobalMenu(page, ['Сети', 'Администрирование', 'Окна', 'Настройки'], `Меню пользователя: ${owner}`);
  await page.getByRole('button', { name: 'Администрирование', exact: true }).click();
  await page.getByRole('button', { name: 'Пользователи', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Пользователи' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('heading', { name: 'Пользователи' })).toBeFocused();
  const create = page.getByRole('button', { name: 'Создать пользователя' });
  await create.click();
  const dialog = page.getByRole('dialog');
  const access = dialog.getByRole('checkbox', { name: 'Разрешить вход в NetMap' });
  await expect(dialog.getByLabel('Логин', { exact: true })).toBeFocused();
  await expect(access).toBeChecked();
  await expect(dialog.getByText(/персональную группу/)).toContainText('При первом входе пользователь должен сменить пароль');
  await page.screenshot({ path: info.outputPath('create-user-ru-light.png') });
  await page.keyboard.press('Escape');
  await expect(create).toBeFocused();
  await create.click();
  await dialog.getByLabel('Логин', { exact: true }).fill(localLogin);
  await dialog.getByLabel('Начальный пароль').fill(localInitial);
  await page.keyboard.press('Tab');
  await expect(access).toBeFocused();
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
    expect(route.request().postDataJSON().grant_app_access).toBe(true);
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

  await create.click();
  await dialog.getByLabel('Логин', { exact: true }).fill(blockedLogin);
  await dialog.getByLabel('Начальный пароль').fill(localInitial);
  await page.keyboard.press('Tab');
  await expect(access).toBeFocused();
  await page.keyboard.press('Space');
  await expect(access).not.toBeChecked();
  await dialog.getByRole('button', { name: 'Подтвердить' }).click();
  await page.getByRole('searchbox', { name: 'Поиск по логину' }).fill(blockedLogin);
  await expect(page.getByRole('row', { name: new RegExp(blockedLogin) })).toBeVisible();
  await page.getByRole('searchbox', { name: 'Поиск по логину' }).fill(localLogin);

  const other = await browser.newContext({ baseURL });
  const member = await other.newPage();
  await member.goto('/login');
  await signIn(member, blockedLogin, localInitial);
  await expect(member.getByRole('alert')).toHaveText('Неверное имя пользователя или пароль.');
  await signIn(member, localLogin, localInitial);
  await replacePassword(member, localInitial, 'changed-local-password-' + randomUUID());
  await expect(member.getByRole('button', { name: 'Администрирование', exact: true })).toHaveCount(0);

  await page.getByRole('button', { name: 'Администрирование', exact: true }).click();
  await page.getByRole('button', { name: 'Группы', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Группы' })).toHaveAttribute('aria-selected', 'true');
  const personal = page.getByRole('row').filter({ hasText: localLogin });
  await expect(page.getByRole('columnheader', { name: 'Вход в NetMap' })).toBeVisible();
  await expect(personal).toContainText('Персональная');
  await expect(personal.getByRole('cell', { name: 'Разрешён', exact: true })).toBeVisible();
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
  await row.getByRole('button', { name: 'Разрешить вход' }).click();
  await expect(dialog.getByText(/Участники этой группы/)).toContainText('смогут войти в NetMap');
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

  try {
    await member.goto('/administration/groups');
    await expect(member).toHaveURL(/\/start$/);
    await personal.getByRole('button', { name: 'Запретить вход' }).click();
    await dialog.getByRole('button', { name: 'Подтвердить' }).click();
    await expect(personal.getByRole('button', { name: 'Разрешить вход' })).toBeVisible();
    await member.reload();
    await expect(member).toHaveURL(/\/start$/);
    const block = row.getByRole('button', { name: 'Запретить вход' });
    await block.click();
    await expect(dialog.getByRole('button', { name: 'Отмена' })).toBeFocused();
    await expect(dialog.getByText(/Участники без допуска/)).toContainText('в действующих сеансах');
    await page.keyboard.press('Escape');
    await expect(block).toBeFocused();
    await block.click();
    await dialog.getByRole('button', { name: 'Подтвердить' }).click();
    await expect(row.getByRole('button', { name: 'Разрешить вход' })).toBeVisible();
    await member.reload();
    await expect(member).toHaveURL(/\/login$/);
  } finally {
    await other.close();
  }

  await page.getByRole('button', { name: 'Настройки', exact: true }).click();
  await page.locator('[id="setting-ui.theme"]').selectOption('dark');
  await page.locator('[id="setting-ui.locale"]').selectOption('en');
  await expectGlobalMenu(page, ['Networks', 'Administration', 'Windows', 'Settings'], `User menu: ${owner}`);
  await page.getByRole('button', { name: 'Administration', exact: true }).click();
  await page.getByRole('button', { name: 'Groups', exact: true }).click();
  await expect(page.getByRole('searchbox', { name: 'Search by name' })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'NetMap sign-in' })).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: groupName })).toContainText('Blocked');
  await page.screenshot({ path: info.outputPath('groups-en.png') });

  // The API permission matrix is covered against PostgreSQL. Exercise how the
  // dialog presents a users-only permission snapshot in the browser.
  await page.route('**/api/auth/administration', async (route) => {
    const response = await route.fetch();
    const snapshot = await response.json();
    await route.fulfill({ response, json: { ...snapshot, permissions: ['app.users.manage'] } });
  });
  await page.getByRole('button', { name: 'Administration', exact: true }).click();
  await page.getByRole('button', { name: 'Users', exact: true }).click();
  const createEn = page.getByRole('button', { name: 'Create user' });
  await createEn.click();
  const limited = dialog.getByRole('checkbox', { name: 'Allow sign-in to NetMap' });
  await expect(limited).toBeDisabled();
  await expect(limited).not.toBeChecked();
  await expect(limited).toHaveAccessibleDescription('You do not have permission to allow sign-in to NetMap.');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath('create-user-en-dark.png') });
  await page.keyboard.press('Escape');
  await expect(createEn).toBeFocused();
  await page.unroute('**/api/auth/administration');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.locator('[id="setting-ui.locale"]').selectOption('ru');
  await page.locator('[id="setting-ui.theme"]').selectOption('system');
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

test('network roots, private URLs, draft closing and receipt recovery', async ({ page, browser, baseURL }, info) => {
  test.setTimeout(60_000);
  if (info.project.name === 'desktop') await page.setViewportSize({ width: 1440, height: 1000 });
  const owner = await signInAsAdministrator(page);
  const suffix = randomUUID().slice(0, 8);
  const names = ['Альфа', 'Бета', 'Гамма'].map((name) => name + ' ' + suffix);
  const roots = page.getByRole('tablist', { name: 'Рабочие контексты' });
  const tabs = page.getByRole('tablist', { name: 'Окна' });
  const networks = () => page.getByRole('button', { name: 'Сети', exact: true }).click();
  const search = page.getByRole('searchbox', { name: 'Поиск сети по названию' });
  const commands = () => page.getByRole('navigation', { name: 'Команды сети' });
  const create = async (name: string) => {
    await page.getByRole('button', { name: 'Создать сеть', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Создать сеть' });
    await expect(dialog.getByLabel('Название', { exact: true })).toBeFocused();
    await dialog.getByLabel('Название', { exact: true }).fill(name);
    await dialog.getByLabel('Описание (необязательно)').fill('Описание ' + name);
    if (name === names[0]) await page.screenshot({ path: info.outputPath('workspace-create.png') });
    await dialog.getByRole('button', { name: 'Создать сеть', exact: true }).click();
  };
  await networks();
  await expect(roots.getByRole('tab', { name: 'Приложение' })).toHaveAttribute('aria-selected', 'true');
  await expect(roots.getByRole('button')).toHaveCount(0);
  await search.fill(suffix);
  await expect(page.getByText('Нет доступных сетей по этому запросу.')).toBeVisible();
  let posts = 0;
  await page.route('**/api/auth/workspaces', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    posts++;
    expect((await (await route.fetch()).json()).status).toBe('applied');
    await route.abort();
  });
  await page.route('**/api/auth/workspaces/*/system-map', (route) => route.abort(), { times: 1 });
  const receipt = page.waitForResponse((response) => response.url().includes('/auth/workspaces/operations/'));
  await create(names[0]);
  expect((await (await receipt).json()).status).toBe('applied');
  await expect(page.getByText('Изменение сети применено. Не удалось обновить данные.')).toBeVisible();
  await page.getByRole('button', { name: 'Повторить чтение', exact: true }).click();
  await expect(page.getByText('В сети пока нет объектов.')).toBeVisible();
  expect(posts).toBe(1);
  const alphaUrl = page.url();
  await page.unroute('**/api/auth/workspaces');

  await networks();
  await expect(search).toHaveValue(suffix);
  await create(names[1]);
  await expect(roots.getByRole('tab', { name: names[1] })).toHaveAttribute('aria-selected', 'true');
  const betaUrl = page.url();
  await networks();
  await create(names[2]);
  await expect(roots.getByRole('tab', { name: names[2] })).toHaveAttribute('aria-selected', 'true');
  await expect(roots.getByRole('tab')).toHaveCount(4);
  await page.screenshot({ path: info.outputPath('workspace-three-roots.png') });

  await roots.getByRole('tab', { name: names[0] }).click();
  await expect(page).toHaveURL(alphaUrl);
  await commands().getByRole('button', { name: 'Свойства сети' }).click();
  const alphaPropertiesUrl = alphaUrl.replace(/\/map$/, '/properties');
  await expect(page).toHaveURL(alphaPropertiesUrl);
  await expect(tabs.getByRole('tab', { name: 'Свойства сети' })).toHaveAttribute('aria-selected', 'true');
  await page.getByLabel('Название', { exact: true }).fill('Сохранённый черновик');
  await roots.getByRole('tab', { name: names[1] }).click();
  await expect(page).toHaveURL(betaUrl);
  await expect(tabs.getByRole('tab')).toHaveCount(1);
  await roots.getByRole('tab', { name: names[0] }).click();
  await expect(page.getByLabel('Название', { exact: true })).toHaveValue('Сохранённый черновик');
  page.once('dialog', (dialog) => dialog.dismiss());
  await roots.getByRole('button', { name: 'Закрыть «' + names[0] + '»' }).click();
  await expect(roots.getByRole('tab')).toHaveCount(4);
  await expect(page).toHaveURL(alphaPropertiesUrl);
  page.once('dialog', (dialog) => dialog.accept());
  await tabs.getByRole('button', { name: 'Закрыть «Свойства сети»' }).click();
  await expect(page).toHaveURL(alphaUrl);
  await expect(roots.getByRole('tab')).toHaveCount(4);
  await expect(tabs.getByRole('tab')).toHaveCount(1);
  await page.getByRole('button', { name: 'Окна', exact: true }).click();
  await expect(page.locator('#window-actions .window-actions-row')).toHaveCount(1);
  await expect(page.locator('#window-actions .window-actions-row').getByRole('button')).toHaveCount(2);
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Настройки', exact: true }).click();
  await expect(page).toHaveURL(/\/settings$/);
  await roots.getByRole('tab', { name: names[0] }).click();
  await expect(page).toHaveURL(alphaUrl);
  await roots.getByRole('tab', { name: 'Приложение' }).click();
  await expect(page).toHaveURL(/\/settings$/);
  await page.goBack();
  await expect(page.getByText('В сети пока нет объектов.')).toBeVisible();
  await page.goForward();
  await expect(page.getByRole('tab', { name: 'Настройки' })).toHaveAttribute('aria-selected', 'true');

  await networks();
  await expect(page.getByRole('table').getByRole('row')).toHaveCount(4);
  await page.screenshot({ path: info.outputPath('workspace-directory.png') });
  const alpha = page.getByRole('row').filter({ hasText: names[0] });
  await alpha.getByRole('button', { name: 'Изменить свойства' }).click();
  const rename = page.getByRole('dialog', { name: 'Изменить свойства' });
  const renamed = 'Переименована ' + suffix;
  await rename.getByLabel('Название', { exact: true }).fill(renamed);
  await rename.getByRole('button', { name: 'Применить' }).click();
  await expect(roots.getByRole('tab', { name: renamed })).toBeVisible();
  await expect(page.getByRole('table').getByRole('button', { name: renamed })).toBeVisible();
  await page.getByRole('table').getByRole('button', { name: renamed }).click();
  await expect(page).toHaveURL(alphaUrl);
  await expect(roots.getByRole('tab')).toHaveCount(4);
  await page.reload();
  await expect(page.getByText('В сети пока нет объектов.')).toBeVisible();
  await expect(roots.getByRole('tab', { name: renamed })).toHaveAttribute('aria-selected', 'true');
  await expect(roots.getByRole('tab')).toHaveCount(2);

  // An ordinary account gets the same private-route denial as a random UUID.
  const initial = 'workspace-reader-' + randomUUID();
  const login = 'r0105-private-' + suffix;
  const identity = await (await page.request.get('/api/auth/protected')).json();
  const administer = async (action: string, fields: Record<string, unknown>) => {
    const response = await page.request.post('/api/auth/administration', {
      headers: { Origin: baseURL!, 'X-NetMap-CSRF': '1', 'X-NetMap-Settings-Context': identity.settings_context },
      data: { action, confirmed: true, operation_id: randomUUID(), ...fields },
    });
    const data = await response.json();
    expect(data.status).toBe('applied');
    return data;
  };
  const user = await administer('create_user', { login, initial_password: initial });
  await administer('set_app_access', { group_id: user.group_id, granted: true });
  const outsider = await browser.newPage({ baseURL });
  try {
    await outsider.goto(alphaUrl);
    await signIn(outsider, login, initial);
    await expect(outsider).toHaveURL(/\/password$/);
    await outsider.getByLabel('Текущий пароль', { exact: true }).fill(initial);
    await outsider.getByLabel('Новый пароль', { exact: true }).fill('new-' + initial);
    await outsider.getByLabel('Подтверждение пароля', { exact: true }).fill('new-' + initial);
    await outsider.getByRole('button', { name: 'Изменить пароль', exact: true }).click();
    await expect(outsider).toHaveURL(/\/workspaces$/);
    await expect(outsider.getByText('Запрошенная сеть недоступна.')).toBeVisible();
    await expect(outsider.getByRole('tab', { name: renamed })).toHaveCount(0);
    await expect(outsider.getByRole('button', { name: 'Создать сеть' })).toHaveCount(0);
  } finally { await outsider.close(); }
  await expect(page.getByRole('button', { name: 'Меню пользователя: ' + owner })).toBeVisible();

  // Exercise the client boundary on revocation of a previously verified context.
  const revokedId = new URL(alphaUrl).pathname.split('/')[2];
  let automaticListReads = 0;
  await page.route('**/api/auth/workspaces?q=*', (route) => {
    automaticListReads++;
    return route.continue();
  });
  await page.route('**/api/auth/workspaces/effective?*', async (route) => {
    const response = await route.fetch();
    const workspaces = await response.json() as { id: string }[];
    await route.fulfill({ response, json: workspaces.filter(({ id }) => id !== revokedId) });
  });
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page).toHaveURL(/\/workspaces$/);
  await expect(page.getByText('Запрошенная сеть недоступна.')).toBeVisible();
  await expect(roots.getByRole('tab', { name: renamed })).toHaveCount(0);
  await expect(page.getByText('В сети пока нет объектов.')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Загрузить сети' })).toBeVisible();
  expect(automaticListReads).toBe(0);

  await page.getByRole('button', { name: 'Администрирование', exact: true }).click();
  await page.getByRole('button', { name: 'Группы', exact: true }).click();
  await page.getByRole('searchbox', { name: 'Поиск по названию' }).fill(login);
  const groupRow = page.getByRole('row').filter({ hasText: login });
  for (const action of ['Разрешить создание сетей', 'Отозвать создание сетей']) {
    await groupRow.getByRole('button', { name: action, exact: true }).click();
    await page.getByRole('dialog', { name: action }).getByRole('button', { name: 'Подтвердить' }).click();
  }
  await expect(groupRow.getByRole('button', { name: 'Разрешить создание сетей' })).toBeVisible();
  await expect(groupRow.getByRole('button', { name: 'Запретить вход', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Настройки', exact: true }).click();
  await page.locator('[id="setting-ui.theme"]').selectOption('dark');
  await page.locator('[id="setting-ui.locale"]').selectOption('en');
  await page.getByRole('button', { name: 'Networks', exact: true }).click();
  await expect(page.getByRole('tablist', { name: 'Work contexts' }).getByRole('tab', { name: 'Application' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.screenshot({ path: info.outputPath('workspace-directory-en-dark.png') });
});

test('network search retains the table and applies only the latest response', async ({ page, baseURL }, info) => {
  test.setTimeout(60_000);
  await signInAsAdministrator(page);
  await page.locator('[id="setting-ui.theme"]').selectOption('light');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  const suffix = randomUUID().slice(0, 8);
  const first = 'Альфа ' + suffix;
  const second = 'Бета ' + suffix;
  const api = '/api/auth/workspaces';
  const identity = await (await page.request.get('/api/auth/protected')).json();
  const headers = { Origin: baseURL!, 'X-NetMap-CSRF': '1', 'X-NetMap-Settings-Context': identity.settings_context };
  const create = async (name: string) => {
    const response = await page.request.post(api, { headers, data: {
      action: 'create', operation_id: randomUUID(), confirmed: true, metadata: { name, description: 'Проверка поиска' },
    } });
    const outcome = await response.json();
    expect(outcome.status).toBe('applied');
    return outcome.workspace_id as string;
  };
  const firstId = await create(first);
  const secondId = await create(second);
  const networks = () => page.getByRole('button', { name: 'Сети', exact: true }).click();
  await networks();
  const search = page.getByRole('searchbox', { name: 'Поиск сети по названию' });
  const createButton = page.getByRole('button', { name: 'Создать сеть', exact: true });
  const table = page.getByRole('table', { name: 'Сети' });
  const column = table.getByRole('columnheader', { name: 'Действия' });
  const rows = table.getByRole('row');
  await search.fill(suffix);
  await expect(rows).toHaveCount(3);
  const initialHeader = await column.boundingBox();
  const initialSearch = await search.boundingBox();
  const initialCreate = await createButton.boundingBox();
  expect(initialHeader).toBeTruthy();
  expect(initialSearch).toBeTruthy();
  expect(initialCreate).toBeTruthy();
  if (info.project.name === 'mobile') expect(initialSearch!.y).toBeGreaterThan(initialCreate!.y);
  else {
    expect(initialSearch!.y).toBe(initialCreate!.y);
    expect(initialSearch!.x).toBeGreaterThan(initialCreate!.x + initialCreate!.width);
  }

  const oldReceived = Promise.withResolvers<void>();
  const newReceived = Promise.withResolvers<void>();
  const releaseOld = Promise.withResolvers<void>();
  const releaseNew = Promise.withResolvers<void>();
  const oldFinished = Promise.withResolvers<void>();
  const requested: string[] = [];
  const listRoute = '**/api/auth/workspaces?q=*';
  await page.route(listRoute, async (route) => {
    const query = new URL(route.request().url()).searchParams.get('q')!;
    requested.push(query);
    if (query !== first && query !== second) return route.continue();
    const response = await route.fetch();
    const older = query === first;
    (older ? oldReceived : newReceived).resolve();
    await (older ? releaseOld : releaseNew).promise;
    try { await route.fulfill({ response }); }
    catch (error) { if (!older) throw error; }
    finally { if (older) oldFinished.resolve(); }
  });
  try {
    await search.fill(first);
    await oldReceived.promise;
    await search.fill('Б');
    await search.fill('Бе');
    await search.fill(second);
    await newReceived.promise;
    expect(requested).toEqual([first, second]);
    await expect(search).toBeFocused();
    await expect(createButton).toBeEnabled();
    await expect(rows).toHaveCount(3);
    expect(await column.boundingBox()).toEqual(initialHeader);
    expect(await search.boundingBox()).toEqual(initialSearch);
    expect(await createButton.boundingBox()).toEqual(initialCreate);
    await page.screenshot({ path: info.outputPath('workspace-search-ru-light.png') });

    releaseNew.resolve();
    await expect(rows).toHaveCount(2);
    await expect(table.getByRole('button', { name: second, exact: true })).toBeVisible();
    releaseOld.resolve();
    await oldFinished.promise;
    await expect(table.getByRole('button', { name: first, exact: true })).toHaveCount(0);
    expect(await column.boundingBox()).toEqual(initialHeader);
    await expect(search).toBeFocused();
  } finally {
    releaseNew.resolve();
    releaseOld.resolve();
    await page.unroute(listRoute);
  }

  await search.fill('Нет такой сети ' + suffix);
  await expect(table.getByText('Нет доступных сетей по этому запросу.')).toBeVisible();
  await expect(table.getByRole('columnheader')).toHaveCount(4);
  expect(await column.boundingBox()).toEqual(initialHeader);
  await search.clear();
  await expect(table.getByRole('button', { name: first, exact: true })).toBeVisible();
  await expect(table.getByRole('button', { name: second, exact: true })).toBeVisible();
  await expect(search).toBeFocused();
  await search.fill(suffix);
  await expect(rows).toHaveCount(3);

  await table.getByRole('button', { name: first, exact: true }).click();
  await expect(page).toHaveURL(new RegExp('/workspaces/' + firstId + '/map$'));
  await networks();
  await table.getByRole('row').filter({ hasText: second }).getByRole('button', { name: 'Открыть', exact: true }).click();
  await expect(page).toHaveURL(new RegExp('/workspaces/' + secondId + '/map$'));
  await networks();
  await table.getByRole('row').filter({ hasText: first }).getByRole('button', { name: 'Открыть', exact: true }).click();
  await expect(page).toHaveURL(new RegExp('/workspaces/' + firstId + '/map$'));
  await expect(page.getByRole('tablist', { name: 'Рабочие контексты' }).getByRole('tab')).toHaveCount(3);

  await page.getByRole('button', { name: 'Настройки', exact: true }).click();
  await page.locator('[id="setting-ui.theme"]').selectOption('dark');
  await page.locator('[id="setting-ui.locale"]').selectOption('en');
  await page.getByRole('button', { name: 'Networks', exact: true }).click();
  await expect(page.getByRole('table', { name: 'Networks' }).getByRole('button', { name: 'Open', exact: true })).toHaveCount(2);
  await expect(page.getByRole('searchbox', { name: 'Search networks by name' })).toHaveValue(suffix);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(info.project.use.viewport!.width);
  await page.screenshot({ path: info.outputPath('workspace-search-en-dark.png') });
});

test('a late Workspace receipt cannot replace a newer tracked intent', async ({ page }) => {
  const owner = await signInAsAdministrator(page);
  const name = 'Поздний ответ ' + randomUUID();
  const newer = randomUUID();
  await page.getByRole('button', { name: 'Сети', exact: true }).click();
  await page.route('**/api/auth/workspaces', async (route) => {
    expect((await (await route.fetch()).json()).status).toBe('applied');
    await route.abort();
  }, { times: 1 });
  await page.route('**/api/auth/workspaces/operations/*', async (route) => {
    const receipt = await route.fetch();
    expect((await receipt.json()).status).toBe('applied');
    await page.evaluate(({ owner, newer }) => sessionStorage.setItem('netmap.workspace.operation.' + owner, newer),
      { owner, newer });
    await route.fulfill({ response: receipt });
  }, { times: 1 });
  await page.getByRole('button', { name: 'Создать сеть', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Создать сеть' });
  await dialog.getByLabel('Название', { exact: true }).fill(name);
  await dialog.getByRole('button', { name: 'Создать сеть', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Проверить исход' })).toBeEnabled();
  expect(await page.evaluate((owner) => sessionStorage.getItem('netmap.workspace.operation.' + owner), owner)).toBe(newer);
  await expect(page).toHaveURL(/\/workspaces$/);
  await expect(page.getByRole('tab', { name })).toHaveCount(0);
});

test('Workspace conflict review preserves drafts and disambiguates same-name contexts', async ({ page, browser, baseURL }, info) => {
  test.setTimeout(60_000);
  const password = 'corrective-01-' + randomUUID();
  const owner = await signInAsAdministrator(page, password);
  const peer = await browser.newPage({ baseURL });
  const suffix = randomUUID().slice(0, 8);
  const original = 'Исходная ' + suffix;
  const renamed = 'Renamed long network with the same label ' + suffix;
  const api = '/api/auth/workspaces';
  const posts: { operation_id: string; expected_revision: string }[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === api && request.method() === 'POST') posts.push(request.postDataJSON());
  });
  try {
    await peer.goto('/start');
    await signIn(peer, owner, password);
    await expect(peer).toHaveURL(/\/start$/);
    const identity = await (await peer.request.get('/api/auth/protected')).json();
    const headers = { Origin: baseURL!, 'X-NetMap-CSRF': '1', 'X-NetMap-Settings-Context': identity.settings_context };
    const mutate = async (data: Record<string, unknown>) => {
      const response = await peer.request.post(api, { headers, data: { ...data, confirmed: true, operation_id: randomUUID() } });
      const outcome = await response.json();
      expect(outcome.status).toBe('applied');
      return outcome.workspace_id as string;
    };
    const create = (name: string) => mutate({ action: 'create', metadata: { name, description: 'Original' } });
    const id = await create(original);
    const edit = async (name: string, description: string) => {
      const current = await (await peer.request.get(api + '/' + id, { headers })).json();
      await mutate({ action: 'edit', workspace_id: id, expected_revision: current.metadata_revision,
        metadata: { name, description } });
      return (await (await peer.request.get(api + '/' + id, { headers })).json()).metadata_revision as string;
    };

    await page.goto('/workspaces/' + id + '/properties');
    const properties = page.getByRole('tabpanel', { name: 'Свойства сети', exact: true });
    await properties.getByLabel('Описание (необязательно)').fill('Черновик свойств');
    const firstRevision = await edit(original, 'Из второй сессии');
    await properties.getByRole('button', { name: 'Применить', exact: true }).click();
    await expect(properties.getByRole('button', { name: 'Применить', exact: true })).toBeDisabled();
    await expect(properties.getByLabel('Описание (необязательно)')).toHaveValue('Черновик свойств');
    await properties.getByRole('button', { name: 'Прочитать актуальные значения' }).click();
    await expect(properties.getByRole('region', { name: 'Актуальные значения' })).toContainText('Из второй сессии');
    await page.screenshot({ path: info.outputPath('workspace-conflict-ru.png') });
    await properties.getByRole('button', { name: 'Сохранить черновик для новой ревизии' }).click();
    await expect(properties.getByRole('button', { name: 'Применить', exact: true })).toBeFocused();
    expect(posts).toHaveLength(1);
    await properties.getByRole('button', { name: 'Применить', exact: true }).click();
    await expect(properties.getByRole('button', { name: 'Применить', exact: true })).toHaveCount(0);
    expect(posts[1].expected_revision).toBe(firstRevision);
    expect(posts[1].operation_id).not.toBe(posts[0].operation_id);

    await page.getByRole('button', { name: 'Настройки', exact: true }).click();
    await page.locator('[id="setting-ui.locale"]').selectOption('en');
    await page.getByRole('button', { name: 'Networks', exact: true }).click();
    const search = page.getByRole('searchbox', { name: 'Search networks by name' });
    await search.fill(original);
    await page.getByRole('row').filter({ hasText: original }).getByRole('button', { name: 'Edit properties' }).click();
    const dialog = page.getByRole('dialog', { name: 'Edit properties' });
    await dialog.getByLabel('Name', { exact: true }).fill(renamed);
    await dialog.getByLabel('Description (optional)').fill('Dialog draft');
    const secondRevision = await edit(renamed, 'Concurrent description');
    await dialog.getByRole('button', { name: 'Apply', exact: true }).click();
    const read = page.waitForRequest((request) => new URL(request.url()).pathname === api + '/' + id);
    await dialog.getByRole('button', { name: 'Read current values' }).click();
    expect((await read).method()).toBe('GET');
    await expect(dialog.getByRole('region', { name: 'Current values' })).toContainText('Concurrent description');
    await expect(dialog.getByLabel('Description (optional)')).toHaveValue('Dialog draft');
    await page.screenshot({ path: info.outputPath('workspace-conflict-en.png') });
    await dialog.getByRole('button', { name: 'Keep draft for current revision' }).click();
    expect(posts).toHaveLength(3);
    await dialog.getByRole('button', { name: 'Apply', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    expect(posts[3].expected_revision).toBe(secondRevision);
    expect(posts[3].operation_id).not.toBe(posts[2].operation_id);
    await expect(page.getByText('No accessible networks match this search.')).toBeVisible();

    const other = await create(renamed);
    await search.fill(renamed);
    for (const workspace of [id, other]) {
      const row = page.getByRole('button', { name: renamed + ' [' + workspace.slice(0, 8) + ']', exact: true });
      await expect(row).toHaveAttribute('title', workspace);
    }
    await page.getByRole('button', { name: renamed + ' [' + other.slice(0, 8) + ']', exact: true }).click();
    const roots = page.getByRole('tablist', { name: 'Work contexts' });
    const firstTab = roots.getByRole('tab', { name: renamed + ' [' + id.slice(0, 8) + ']', exact: true });
    const secondTab = roots.getByRole('tab', { name: renamed + ' [' + other.slice(0, 8) + ']', exact: true });
    await expect(firstTab).toHaveAttribute('aria-description', id);
    await expect(secondTab).toHaveAttribute('aria-description', other);
    await expect(page.getByRole('tabpanel', { name: 'General map', exact: true })).toBeVisible();
    await page.screenshot({ path: info.outputPath('workspace-same-name.png') });
    await firstTab.click();
    const firstProperties = page.getByRole('tabpanel', { name: 'Network properties', exact: true });
    await expect(firstProperties.getByLabel('Description (optional)')).toHaveValue('Dialog draft');
    await firstProperties.getByLabel('Description (optional)').fill('Private draft');
    await edit(renamed, 'Latest');
    await firstProperties.getByRole('button', { name: 'Apply', exact: true }).click();
    await page.route('**' + api + '/' + id, (route) =>
      route.fulfill({ status: 404, json: { code: 'workspace_unavailable' } }), { times: 1 });
    await firstProperties.getByRole('button', { name: 'Read current values' }).click();
    await expect(page.getByText('The requested network is unavailable.')).toBeVisible();
    await expect(firstTab).toHaveCount(0);
    await expect(roots.getByRole('tab', { name: renamed, exact: true })).toHaveAttribute('aria-description', other);
    await page.getByRole('button', { name: renamed + ' [' + id.slice(0, 8) + ']', exact: true }).click();
    await page.getByRole('navigation', { name: 'Network commands' }).getByRole('button', { name: 'Network properties' }).click();
    await expect(firstProperties.getByLabel('Description (optional)')).toHaveValue('Latest');
  } finally { await peer.close(); }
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
