// @ts-check
const { test, expect } = require('@playwright/test');
const { loadApp, addTask, getTaskItems, seedIndexedDB } = require('./helpers.cjs');

// Local YYYY-MM-DD, `days` from today
const dayKey = (days) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-');
};

test.describe('Scheduled tasks (t:YYYY-MM-DD)', () => {
  test.beforeEach(async ({ page }) => {
    await loadApp(page);
    await page.goto('/#tasks');
  });

  test('task added with a future t: shows under Upcoming, not Today', async ({ page }) => {
    await addTask(page, { raw: '#SCH2 Today work' });
    await addTask(page, { raw: `#SCH1 Write report t:${dayKey(2)}` });

    const today = (await getTaskItems(page)).map(t => t.exid);
    expect(today).toEqual(['SCH2']);
    const upcoming = page.locator('task-list [data-upcoming]');
    await expect(upcoming).toBeVisible();
    await upcoming.locator('summary').click();
    await expect(upcoming.locator(`[data-date="${dayKey(2)}"] [data-exid="SCH1"]`)).toBeVisible();

    // Still upcoming after reload
    await page.reload();
    await page.waitForSelector('task-list [data-upcoming]:not([hidden])');
    await page.waitForSelector('[data-task-totals] li[data-exid]');
    expect((await getTaskItems(page)).map(t => t.exid)).toEqual(['SCH2']);
  });

  test('starting an upcoming task moves it to today', async ({ page }) => {
    await addTask(page, { raw: `#SCH3 Later t:${dayKey(3)}` });
    const upcoming = page.locator('task-list [data-upcoming]');
    await upcoming.locator('summary').click();
    await upcoming.locator('[data-exid="SCH3"] button[name="start"]').click();

    await expect(page.locator('[data-task-totals] li[data-exid="SCH3"]')).toBeVisible();
    await expect(upcoming).toBeHidden();
  });

  test('overdue scheduled task carries over; rescheduling in task detail moves it to Upcoming', async ({ page }) => {
    const old = new Date(Date.now() - 5 * 864e5).toISOString();
    await seedIndexedDB(page, { tasks: [{ exid: 'SCH4', id: 4, description: 'Overdue', scheduled: dayKey(-2), deleted: false, lastModified: old }] });
    await page.reload();
    await expect(page.locator('[data-task-totals] li[data-exid="SCH4"]')).toBeVisible();

    await page.goto('/#task/SCH4');
    await page.fill('task-detail input[name="scheduled"]', dayKey(4));
    await page.click('task-detail button[type="submit"]');
    await expect(page.locator('[data-task-totals] li[data-exid="SCH4"]')).toHaveCount(0);
    await expect(page.locator('task-list [data-upcoming]')).toBeVisible();
  });

  test('add form date pickers schedule the task and set its due date', async ({ page }) => {
    await page.fill('task-list input[name="taskRaw"]', '#SCH5 Picked');
    await page.click('task-list details summary');
    await page.fill('task-list input[name="scheduled"]', dayKey(1));
    await page.fill('task-list input[name="due"]', dayKey(6));
    await page.click('task-list button[type="submit"]');

    await expect(page.locator('[data-task-totals] li[data-exid="SCH5"]')).toHaveCount(0);
    const upcoming = page.locator('task-list [data-upcoming]');
    await upcoming.locator('summary').click();
    await expect(upcoming.locator(`[data-date="${dayKey(1)}"] [data-exid="SCH5"]`)).toBeVisible();

    await page.goto('/#task/SCH5');
    await expect(page.locator('task-detail input[name="due"]')).toHaveValue(dayKey(6));
    await expect(page.locator('task-detail input[name="scheduled"]')).toHaveValue(dayKey(1));
  });
});
