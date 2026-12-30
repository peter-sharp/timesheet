// Search + "More info" fields: they narrow the results and are saved by the "Create" button
// User journeys in the browser: e2e/search-fields.spec.cjs
import TimesheetDB from '../timesheetDb.js';
import { matchesTask } from '../utils/taskSearch.js';

const appContext = document.querySelector('app-context');
const wait = (ms = 150) => new Promise(r => setTimeout(r, ms));
const past = new Date(Date.now() - 5 * 864e5);

async function setup(tasks = []) {
  await import('../tasks/task-list.js');
  const db = await TimesheetDB();
  for (const t of await db.getAllTasksIncludingDeleted(Infinity)) await db.permanentlyDeleteTask(t.exid);
  for (const t of tasks) await db.addTask({ deleted: false, lastModified: past, ...t });
  appContext.tasks.value = [];
  appContext.newEntry.value = {};
  const form = document.querySelector('app-context > task-list [data-new-task]');
  form.reset();
  return { db, form, results: document.querySelector('app-context > task-list [data-search-results]') };
}

const type = async (form, name, value) => {
  form.elements[name].value = value;
  form.elements[name].dispatchEvent(new Event('input', { bubbles: true }));
  await wait();
};
const exids = (results) => [...results.querySelectorAll('li[data-exid]')].map(li => li.dataset.exid).sort().join();

TestRunner.test('search fields: matchesTask combines query and fields', () => {
  const task = { exid: 'AB1', description: 'Fix header', projects: ['web_app', 'ops'], client: 'Acme', estimate: '1.50', due: '2026-12-31', scheduled: '2026-12-20' };
  const cases = [
    [{}, true], [{ client: 'acm' }, true], [{ client: 'other' }, false],
    [{ project: 'web app' }, true], [{ project: '+web +ops' }, true], [{ project: '+web +nope' }, false], [{ project: '+' }, true],
    [{ exid: 'ab' }, true], [{ estimate: '1.5' }, true], [{ estimate: '2' }, false],
    [{ due: '2026-12-31', scheduled: '2026-12-20' }, true], [{ due: '2026-12-30' }, false]
  ];
  for (const [fields, expected] of cases) {
    TestRunner.assertEquals(matchesTask(task, 'HEADER', fields), expected, JSON.stringify(fields));
  }
  TestRunner.assertEquals(matchesTask(task, 'footer', { client: 'acme' }), false, 'query must match too');
});

TestRunner.test('search fields: narrow today and archived results', async () => {
  const { form, results } = await setup([
    { exid: 'OLDA', description: 'Report old', client: 'acme' },
    { exid: 'OLDB', description: 'Report old', client: 'other' }
  ]);
  appContext.tasks.value = [
    { exid: 'NOWA', description: 'Report now', client: 'acme' },
    { exid: 'NOWB', description: 'Report now', client: 'other' }
  ];
  await type(form, 'taskRaw', 'report');
  TestRunner.assertEquals(exids(results), 'NOWA,NOWB,OLDA,OLDB', 'query alone matches all');
  await type(form, 'client', 'acme');
  TestRunner.assertEquals(exids(results), 'NOWA,OLDA', 'client narrows both sections');
  await type(form, 'client', '');
  TestRunner.assertEquals(exids(results), 'NOWA,NOWB,OLDA,OLDB', 'clearing the field widens again');
  await type(form, 'taskRaw', '');
});

TestRunner.test('search fields: field filter applies before the archived result limit', async () => {
  const { db } = await setup([
    ...Array.from({ length: 5 }, (_, i) => ({ exid: `L${i}`, description: 'Report' })),
    { exid: 'LZ', description: 'Report', client: 'acme' }
  ]);
  const found = await db.searchArchivedTasks('report', 2, { client: 'acme' });
  TestRunner.assertEquals(found.map(t => t.exid).join(), 'LZ');
});

TestRunner.test('search fields: Create saves the More info fields and clears them', async () => {
  const { db, form, results } = await setup();
  await type(form, 'taskRaw', 'Write docs');
  for (const [name, value] of Object.entries({ exid: 'NEW1', project: '+docs +web', client: 'acme', estimate: '1.5', due: '2099-01-02' })) {
    await type(form, name, value);
  }
  results.querySelector('.search-create-btn').click();
  await wait(300);

  const [stored] = await db.getTasksByExids(['NEW1']);
  const listed = appContext.tasks.value.filter(t => t.exid === 'NEW1');
  TestRunner.assertEquals(listed.length, 1, 'added once');
  TestRunner.assert(stored, 'persisted');
  TestRunner.assertEquals(stored.description, 'Write docs');
  TestRunner.assertEquals(stored.projects.join(), 'docs,web');
  TestRunner.assertEquals(stored.client, 'acme');
  TestRunner.assertEquals(stored.estimate, '1.5');
  TestRunner.assertEquals(stored.due, '2099-01-02');
  for (const name of ['taskRaw', 'exid', 'project', 'client', 'estimate', 'due']) {
    TestRunner.assertEquals(form.elements[name].value, '', `${name} cleared`);
  }
  TestRunner.assert(results.hidden, 'search closed');
  await setup();
});
