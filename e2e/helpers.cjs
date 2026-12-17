// @ts-check

/**
 * Clear all browser storage (IndexedDB, localStorage, sessionStorage)
 * Call this before each test for a clean slate.
 */
async function clearAllData(page) {
  await page.evaluate(async () => {
    localStorage.clear();
    sessionStorage.clear();
    const dbs = await indexedDB.databases();
    for (const db of dbs) {
      if (db.name) indexedDB.deleteDatabase(db.name);
    }
  });
}

/**
 * Navigate to the app and wait for it to be ready.
 * Clears data first for a fresh state.
 */
async function loadApp(page) {
  await page.goto('/');
  await clearAllData(page);
  await page.goto('/');
  // Wait for custom elements to upgrade and render
  await page.waitForSelector('task-list form[data-new-task]', { timeout: 10000 });
}

/**
 * Add a task via the task form on the tasks page.
 */
async function addTask(page, { raw, exid = '', client = '' } = {}) {
  await page.goto('/#tasks');
  await page.waitForSelector('task-list form[data-new-task]');
  await page.fill('task-list input[name="taskRaw"]', raw);
  if (exid || client) {
    await page.click('task-list details summary');
    if (exid) await page.fill('task-list input[name="exid"]', exid);
    if (client) await page.fill('task-list input[name="client"]', client);
  }
  await page.click('task-list button[type="submit"]');
  // Wait for the task to appear in the list
  await page.waitForTimeout(200);
}

/**
 * Get all visible task items from the task list.
 * Returns array of { exid, description, client, projects }.
 * Rows render todo.txt style (`client:acme`, `+proj`); the prefixes are stripped here.
 */
async function getTaskItems(page) {
  return page.evaluate(() => {
    const items = document.querySelectorAll('[data-task-totals] li[data-exid]');
    return Array.from(items).map(li => ({
      exid: li.dataset.exid,
      description: li.querySelector('[data-description]')?.textContent?.trim() || '',
      client: (li.querySelector('[data-client]')?.textContent?.trim() || '').replace(/^client:/, ''),
      projects: Array.from(li.querySelectorAll('[data-project] a')).map(a => a.textContent.trim().replace(/^\+/, '')),
    }));
  });
}

/**
 * Add a time entry via the timeline new entry form.
 */
async function addEntry(page, { task, timeStart, timeEnd, annotation = '' }) {
  await page.goto('/#time-entries');
  await page.waitForSelector('time-sheet section[data-new="entry"]', { timeout: 10000 });

  const newSection = page.locator('time-sheet section[data-new="entry"]');
  await newSection.locator('input[name="task"]').fill(task);
  await newSection.locator('input[name="time_start"]').fill(timeStart);
  await newSection.locator('input[name="time_end"]').fill(timeEnd);
  await newSection.locator('input[name="annotation"]').fill(annotation || 'work');
  // Trigger focusout to submit — click body to blur all inputs
  await page.locator('body').click({ position: { x: 0, y: 0 } });
  await page.waitForTimeout(500);
}

/**
 * Get all visible time entry items from the timeline.
 * Returns array of { id, task, timeStart, timeEnd }.
 */
async function getEntryItems(page) {
  return page.evaluate(() => {
    // Each entry is a collapsible <details data-id>; its inputs exist while collapsed
    const sections = document.querySelectorAll('#time_entries details[data-id]');
    return Array.from(sections).map(section => ({
      id: section.dataset.id,
      task: section.querySelector('input[name="task"]')?.value || '',
      timeStart: section.querySelector('input[name="time_start"]')?.value || '',
      timeEnd: section.querySelector('input[name="time_end"]')?.value || '',
    }));
  });
}

/**
 * Seed IndexedDB directly with tasks and entries that have controlled lastModified dates.
 * Must be called after loadApp (so the DB schema exists).
 * @param {import('@playwright/test').Page} page
 * @param {{ tasks?: Array, entries?: Array }} data
 */
async function seedIndexedDB(page, { tasks = [], entries = [] }) {
  await page.evaluate(async ({ tasks, entries }) => {
    const request = indexedDB.open('timesheet'); // current version, whatever it is
    const db = await new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });

    const tx = db.transaction(['tasks', 'entries'], 'readwrite');

    for (const task of tasks) {
      if (task.lastModified) task.lastModified = new Date(task.lastModified);
      tx.objectStore('tasks').add(task);
    }
    for (const entry of entries) {
      if (entry.lastModified) entry.lastModified = new Date(entry.lastModified);
      if (entry.start) entry.start = new Date(entry.start);
      if (entry.end) entry.end = new Date(entry.end);
      tx.objectStore('entries').add(entry);
    }

    await new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });

    db.close();
  }, { tasks, entries });
}

/**
 * Seed a mock file handle record in IndexedDB fileHandles store.
 * Used for testing the file-sync-menu UI without actual file system access.
 */
async function seedFileHandle(page, key, fileName) {
  await page.evaluate(async ({ key, fileName }) => {
    const request = indexedDB.open('timesheet'); // current version, whatever it is
    const db = await new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    // A real (OPFS) handle so permission checks work; OPFS access is always granted
    const dir = await navigator.storage.getDirectory();
    const handle = await dir.getFileHandle(fileName, { create: true });
    const tx = db.transaction(['fileHandles'], 'readwrite');
    tx.objectStore('fileHandles').put({ key, handle, fileName, linkedAt: new Date() });
    await new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }, { key, fileName });
}

/**
 * Expand the first timeline entry (a <details>) so its form can be used.
 * Returns its locator.
 */
async function openFirstEntry(page) {
  const entry = page.locator('#time_entries details[data-id]').first();
  if (!(await entry.evaluate(el => el.open))) await entry.locator('summary').click();
  return entry;
}

module.exports = { openFirstEntry, clearAllData, loadApp, addTask, getTaskItems, addEntry, getEntryItems, seedIndexedDB, seedFileHandle };
