// @ts-check
const { test, expect } = require('@playwright/test');
const { loadApp } = require('./helpers.cjs');

// Links an OPFS file as todo.txt (a real FileSystemFileHandle, permission always granted)
async function linkTodo(page, text) {
  await page.evaluate(async (text) => {
    const dir = await navigator.storage.getDirectory();
    const handle = await dir.getFileHandle('todo.txt', { create: true });
    const w = await handle.createWritable(); await w.write(text); await w.close();
    const { storeHandle } = await import('/fileSync.js');
    await storeHandle('todoFile', handle, 'todo.txt');
    await document.querySelector('app-context').syncFiles();
  }, text);
}

const writeTodo = (page, text) => page.evaluate(async (text) => {
  const dir = await navigator.storage.getDirectory();
  const handle = await dir.getFileHandle('todo.txt');
  const w = await handle.createWritable(); await w.write(text); await w.close();
}, text);

const sync = (page) => page.evaluate(() => document.querySelector('app-context').syncFiles());

const readTodo = (page) => page.evaluate(async () => {
  const dir = await navigator.storage.getDirectory();
  return (await (await dir.getFileHandle('todo.txt')).getFile()).text();
});

test.describe('todo.txt inbound edits', () => {
  test.beforeEach(async ({ page }) => {
    await loadApp(page);
    await page.evaluate(async () => {
      const dir = await navigator.storage.getDirectory();
      await dir.removeEntry('todo.txt').catch(() => {});
    });
  });

  test('added + edited tasks and project lines appear in task and project lists', async ({ page }) => {
    await linkTodo(page, '#111 Existing task +alpha');
    await expect(page.locator('task-list')).toContainText('Existing task');

    await page.goto('/#projects');
    await expect(page.locator('projects-page')).toContainText(/alpha/i);

    // Edit the file while the projects page is open
    await writeTodo(page, [
      '#111 Existing task renamed +alpha',
      'Brand new task +beta',
      'Gamma website project:gamma due:2027-01-10',
    ].join('\n'));

    await expect(page.locator('projects-page')).toContainText(/gamma/i, { timeout: 15000 }) // picked up by the file poll;
    await expect(page.locator('projects-page')).toContainText(/beta/i);

    await page.goto('/#');
    await expect(page.locator('task-list')).toContainText('Existing task renamed');
    await expect(page.locator('task-list')).toContainText('Brand new task');
    await expect(page.locator('file-sync-status summary')).toContainText('Synced');
  });

  test('project with no due date or logged time added in todo.txt is listed', async ({ page }) => {
    await linkTodo(page, '#1 Seed task');
    await expect(page.locator('task-list')).toContainText('Seed task');
    await writeTodo(page, '#1 Seed task\nDelta work project:delta');
    await sync(page);
    await page.goto('/#projects');
    await expect(page.locator('projects-page')).toContainText(/delta/i);
  });

  test('a line saved without #exid is only added once and gets an exid', async ({ page }) => {
    await linkTodo(page, '#1 Seed task');
    await expect(page.locator('task-list')).toContainText('Seed task');
    await writeTodo(page, '#1 Seed task\nNo id task');
    // Two overlapping passes: the second must reuse the first's exid for the line
    await page.evaluate(() => { const c = document.querySelector('app-context'); c.syncFiles(); return c.syncFiles(); });
    await sync(page);
    await expect(page.locator('task-list')).toContainText('No id task');
    await expect.poll(() => readTodo(page)).toMatch(/#\S+ No id task/);
    expect((await readTodo(page)).match(/No id task/g)).toHaveLength(1);
  });

  test('status line explains edits to a task deleted in the app', async ({ page }) => {
    await linkTodo(page, '#9 Doomed task');
    await expect(page.locator('task-list')).toContainText('Doomed task');
    await page.evaluate(async () => {
      const ctx = document.querySelector('app-context');
      ctx.dispatchEvent(new CustomEvent('updateState', { detail: { type: 'deleteTask', exid: '9' } }));
    });
    await expect(page.locator('task-list')).not.toContainText('Doomed task');
    await page.evaluate(() => document.querySelector('app-context').syncFiles());
    await writeTodo(page, '#9 Doomed task edited');
    await page.evaluate(() => document.querySelector('app-context').syncFiles());
    await expect(page.locator('file-sync-status summary')).toContainText('1 warning');
    await page.locator('file-sync-status summary').click();
    await expect(page.locator('file-sync-status [data-warnings]')).toContainText('deleted in the app');
  });

  test('status line asks for access when permission has lapsed', async ({ page }) => {
    await linkTodo(page, '#1 Seed task');
    await expect(page.locator('task-list')).toContainText('Seed task');
    await page.evaluate(() => {
      FileSystemFileHandle.prototype.queryPermission = async () => 'prompt';
      document.querySelector('app-context').syncFiles();
    });
    await expect(page.locator('file-sync-status summary')).toContainText('access needed');
    await page.locator('file-sync-status summary').click();
    await expect(page.locator('file-sync-status [name="grantAccess"]')).toBeVisible();
  });

  test.describe('with a second tab open', () => {
    const openSecondTab = async (context) => {
      const page2 = await context.newPage();
      await page2.goto('/');
      await page2.waitForSelector('task-list form[data-new-task]');
      await sync(page2);
      return page2;
    };

    test('other tab shows the edit and never writes its stale copy back', async ({ page, context }) => {
      await linkTodo(page, '#1 One\n#2 Two');
      const page2 = await openSecondTab(context);
      await writeTodo(page, (await readTodo(page)).replace('One', 'One edited') + '\n#3 Three new');
      await sync(page);
      await expect(page2.locator('task-list')).toContainText('One edited');
      await sync(page2);
      expect(await readTodo(page)).toContain('One edited');
      await expect(page2.locator('task-list')).toContainText('Three new');
    });

    test('stale tab reloads before syncing even without the cross-tab message', async ({ page, context }) => {
      await linkTodo(page, '#1 One\n#2 Two');
      const page2 = await openSecondTab(context);
      await page2.evaluate(() => document.querySelector('app-context')._channel?.close());
      await writeTodo(page, (await readTodo(page)).replace('One', 'One edited'));
      await sync(page);
      await sync(page2);
      expect(await readTodo(page)).toContain('One edited');
      await expect(page2.locator('task-list')).toContainText('One edited');
    });
  });
});
