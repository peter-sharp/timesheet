// @ts-check
const { test, expect } = require('@playwright/test');
const { loadApp, addTask } = require('./helpers.cjs');

const row = '[data-task-totals] li[data-exid="SN1"]';

test('snow falls behind the page only while tracking, and can be switched off', async ({ page }) => {
  await loadApp(page);
  await addTask(page, { raw: '#SN1 Focus' });
  const snow = page.locator('focus-snow');
  await expect(snow).toBeHidden();

  await page.locator(row).hover();
  await page.click(`${row} button[name="start"]`);
  await expect(snow).toHaveCSS('visibility', 'visible');
  const top = () => snow.locator('span').last().evaluate(el => getComputedStyle(el).translate);
  const before = await top();
  await expect.poll(top).not.toBe(before);

  // Behind the content: still clickable
  await page.locator(row).hover();
  await page.click(`${row} button[name="stop"]`);
  await expect(snow).not.toHaveAttribute('data-active');
  await page.locator(row).hover();
  await page.click(`${row} button[name="start"]`);

  await page.goto('/#settings');
  await page.uncheck('settings-form input[name="snowEffect"]');
  await page.click('settings-form button[type="submit"]');
  await expect(snow).not.toHaveAttribute('data-active');
  await page.reload();
  await expect(page.locator('settings-form input[name="snowEffect"]')).not.toBeChecked();
  await expect(snow).not.toHaveAttribute('data-active');
});

test('no snow with reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await loadApp(page);
  await addTask(page, { raw: '#SN1 Focus' });
  await page.locator(row).hover();
  await page.click(`${row} button[name="start"]`);
  await expect(page.locator('focus-snow')).toHaveAttribute('data-active');
  await expect(page.locator('focus-snow')).toHaveCSS('display', 'none');
});
