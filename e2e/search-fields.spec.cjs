// @ts-check
// "More info" fields narrow a search and are saved by the "+ Create" button
const { test, expect } = require('@playwright/test');
const { loadApp, addTask } = require('./helpers.cjs');

test('fields narrow the search, and Create saves them', async ({ page }) => {
  await loadApp(page);
  await addTask(page, { raw: '#SF1 Report client:acme' });
  await addTask(page, { raw: '#SF2 Report client:other' });

  const rows = page.locator('task-list [data-search-results] li[data-exid]');
  await page.fill('task-list input[name="taskRaw"]', 'report');
  await expect(rows).toHaveCount(2);
  await page.locator('[data-new-task] summary').click();
  await page.fill('task-list input[name="client"]', 'acme');
  await expect(rows).toHaveCount(1);
  await expect(rows).toHaveAttribute('data-exid', 'SF1');

  await page.fill('task-list input[name="exid"]', 'SF3');
  await page.fill('task-list input[name="estimate"]', '1.5');
  await page.click('.search-create-btn');
  const created = page.locator('[data-task-totals] li[data-exid="SF3"]');
  await expect(created).toContainText('client:acme');
  await expect(created).toContainText('estimate:1.5');
  await expect(page.locator('task-list input[name="client"]')).toHaveValue('');
  await page.reload();
  await expect(created).toContainText('client:acme');
});
