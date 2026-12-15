// @ts-check
// Editing a project (name/due) and its tasks list from the project page (#project/<tag>)
const { test, expect } = require('@playwright/test');
const { loadApp } = require('./helpers.cjs');

const old = '2020-01-01T00:00:00.000Z';

// Seeds tasks into the app's IndexedDB at whatever schema version it is on
async function seedTasks(page, tasks) {
  await page.evaluate(async (tasks) => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('timesheet');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const tx = db.transaction(['tasks'], 'readwrite');
    for (const task of tasks) tx.objectStore('tasks').add({ ...task, lastModified: new Date(task.lastModified) });
    await new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }, tasks);
}

async function openProject(page, tag) {
  await page.goto(`/#project/${tag}`);
  await page.reload();
  await expect(page.locator('project-detail [data-found]')).toBeVisible({ timeout: 10000 });
}

test.describe('Project editing', () => {
  test.beforeEach(async ({ page }) => {
    await loadApp(page);
    await seedTasks(page, [
      { exid: 'owner', description: 'Site', projects: [], due: '2027-01-10', lastModified: old, metadata: { project: 'site' } },
      { exid: 'page', description: 'Home page', projects: ['site'], archived: true, lastModified: old },
      { exid: 'free', description: 'Unassigned job', projects: [], lastModified: old },
      { exid: 'busy', description: 'Other job', projects: ['other'], lastModified: old }
    ]);
    await openProject(page, 'site');
  });

  test('rename and due date save and follow the new tag', async ({ page }) => {
    const form = page.locator('project-detail form[data-edit]');
    await expect(form.locator('[name="name"]')).toHaveValue('site');
    await expect(form.locator('[name="due"]')).toHaveValue('2027-01-10');
    await form.locator('[name="name"]').fill('web site');
    await form.locator('[name="due"]').fill('2027-02-20');
    await form.locator('button[type="submit"]').click();

    await expect(page).toHaveURL(/#project\/web_site$/);
    await expect(page.locator('project-detail [data-name]')).toHaveText('web site');
    await expect(form.locator('[name="due"]')).toHaveValue('2027-02-20');
    await expect(page.locator('project-detail [data-tasks] li[data-exid="page"]')).toBeVisible();
  });

  test('renaming onto an existing project shows an error', async ({ page }) => {
    const form = page.locator('project-detail form[data-edit]');
    await form.locator('[name="name"]').fill('other');
    await form.locator('button[type="submit"]').click();
    await expect(page.locator('project-detail [data-error]')).toContainText('other');
    await expect(page).toHaveURL(/#project\/site$/);
  });

  test('tick a member task done', async ({ page }) => {
    const row = page.locator('project-detail [data-tasks] li[data-exid="page"]');
    await row.locator('input[name="complete"]').check({ force: true });
    await expect(row).toHaveClass(/project-detail__task--done/);
    await expect(page.locator('project-detail [data-stat="progress"]')).toContainText('1/1');
  });

  test('add a task and link an unassigned one', async ({ page }) => {
    const add = page.locator('project-detail form[data-add-task]');
    await add.locator('[name="description"]').fill('Contact form');
    await add.locator('button[type="submit"]').click();
    await expect(page.locator('project-detail [data-tasks] li', { hasText: 'Contact form' })).toBeVisible();

    // Same field suggests existing tasks to link (unassigned first); picking one links it
    const options = await page.locator('project-detail #projectDetailLinkable option').evaluateAll(opts => opts.map(o => o.value));
    expect(options.slice(0, 2)).toEqual(['Unassigned job #free', 'Other job #busy']);
    await add.locator('[name="description"]').fill('Unassigned job #free');
    await add.locator('button[type="submit"]').click();
    await expect(page.locator('project-detail [data-tasks] li[data-exid="free"]')).toBeVisible();
  });

  test('archived task opens in task detail and Save returns to the project', async ({ page }) => {
    await page.locator('project-detail [data-tasks] li[data-exid="page"] a').click();
    const form = page.locator('task-detail form');
    await expect(form.locator('[name="description"]')).toHaveValue('Home page');
    await expect(page.locator('task-detail .task-detail__back')).toHaveAttribute('href', '#project/site');
    await form.locator('[name="description"]').fill('Landing page');
    await form.locator('button[type="submit"]').click();
    await expect(page).toHaveURL(/#project\/site$/);
    await expect(page.locator('project-detail [data-tasks] li[data-exid="page"]')).toContainText('Landing page');
  });
});
