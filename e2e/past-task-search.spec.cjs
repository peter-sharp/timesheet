// @ts-check
// Past tasks are found by searching from the task input (replaced the prev-tasks datalist)
const { test, expect } = require('@playwright/test');
const { loadApp, addTask, getTaskItems, seedIndexedDB } = require('./helpers.cjs');

const daysAgo = (days) => new Date(Date.now() - days * 864e5).toISOString();

test.describe('Past task search', () => {
  test.beforeEach(async ({ page }) => {
    await loadApp(page);
    await seedIndexedDB(page, {
      tasks: [
        { exid: 'HIST1', id: 1, description: 'Historical task one', client: 'oldclient', lastModified: daysAgo(1), deleted: false },
        { exid: 'HIST2', id: 2, description: 'Historical task two', lastModified: daysAgo(2), deleted: false },
        { exid: 'GONE1', id: 3, description: 'Historical task deleted', lastModified: daysAgo(1), deleted: true }
      ]
    });
    await page.reload();
    await page.goto('/#tasks');
    await page.waitForSelector('task-list form[data-new-task]');
  });

  test('search lists past tasks separately from today\'s, excluding deleted', async ({ page }) => {
    await addTask(page, { raw: '#TODAY1 Historical task today' });
    await page.fill('task-list input[name="taskRaw"]', 'historical');
    await page.waitForTimeout(400);

    const results = page.locator('task-list [data-search-results]');
    const past = results.locator('li.task-item--archived-result');
    await expect(past.filter({ hasText: 'HIST1' })).toHaveCount(1);
    await expect(past.filter({ hasText: 'HIST2' })).toHaveCount(1);
    await expect(past.filter({ hasText: 'TODAY1' })).toHaveCount(0);
    await expect(past.filter({ hasText: 'GONE1' })).toHaveCount(0);
    await expect(results.locator('li[data-exid="TODAY1"]')).toHaveCount(1);
  });

  test('a past task can be added back to today', async ({ page }) => {
    await page.fill('task-list input[name="taskRaw"]', 'HIST1');
    await page.waitForTimeout(400);
    await page.click('task-list [data-search-results] li[data-exid="HIST1"] .task-item__add-to-today');
    await page.waitForTimeout(300);

    expect((await getTaskItems(page)).map(t => t.exid)).toContain('HIST1');
    await page.reload();
    await page.waitForSelector('[data-task-totals] li[data-exid="HIST1"]');
  });
});
