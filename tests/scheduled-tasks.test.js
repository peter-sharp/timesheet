// Scheduled start dates (todo.txt t:YYYY-MM-DD): hidden until their day, then carried over until complete
// User journeys in the browser: e2e/scheduled-tasks.spec.cjs
import TimesheetDB from '../timesheetDb.js';
import { lineToTask, taskToLine } from '../todoTxtFormat.js';
import { dateKey, groupByScheduled } from '../utils/schedule.js';

const appContext = document.querySelector('app-context');

const dayOffset = (days) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  d.setHours(9, 0, 0, 0);
  return d;
};
const dayKey = (days) => dateKey(dayOffset(days));
const wait = (ms = 100) => new Promise(r => setTimeout(r, ms));

async function seed(tasks = []) {
  const db = await TimesheetDB();
  for (const task of await db.getAllTasksIncludingDeleted(Infinity)) await db.permanentlyDeleteTask(task.exid);
  for (const entry of await db.getAllEntries()) await db.permanentlyDeleteEntry(entry.id);
  for (const task of tasks) await db.addTask(task);
  appContext.tasks.value = [];
  appContext.entries.value = [];
  appContext.newEntry.value = {};
  return db;
}

const task = (exid, extra = {}) => ({ exid, description: exid, deleted: false, lastModified: dayOffset(-5), ...extra });
const listed = (exid) => appContext.tasks.value.some(t => String(t.exid) === exid);
const upcoming = (exid) => appContext.upcomingTasks.value.some(t => String(t.exid) === exid);
const dispatch = (detail) => appContext.dispatchEvent(new CustomEvent('updateState', { detail, bubbles: true }));

TestRunner.test('schedule: t: round-trips through todo.txt as task.scheduled', () => {
  const parsed = lineToTask('#S1 Write report +acme t:2026-12-22 due:2026-12-31 foo:bar');
  TestRunner.assertEquals(parsed.scheduled, '2026-12-22', 't: parsed into scheduled');
  TestRunner.assertEquals(parsed.metadata?.t, undefined, 't: is not left in metadata');
  TestRunner.assertEquals(parsed.metadata?.foo, 'bar', 'other metadata kept');
  const line = taskToLine(parsed);
  TestRunner.assert(line.includes('t:2026-12-22'), `line keeps t:, got ${line}`);
  TestRunner.assertEquals(line.match(/\bt:/g).length, 1, 't: written once');
  TestRunner.assertEquals(lineToTask('#S2 No date').scheduled, '', 'no t: means no schedule');
  TestRunner.assertEquals(lineToTask('#S3 Bad t:soon').metadata?.t, 'soon', 'non-date t: stays as plain metadata');
});

TestRunner.test('schedule: groupByScheduled groups by date, furthest first', () => {
  const groups = groupByScheduled([
    { exid: 'a', scheduled: '2026-12-22' }, { exid: 'b', scheduled: '2026-12-18' }, { exid: 'c', scheduled: '2026-12-22' }
  ]);
  TestRunner.assertEquals(groups.map(g => g.date).join(), '2026-12-22,2026-12-18', 'dates sorted');
  TestRunner.assertEquals(groups[0].tasks.length, 2, 'same-day tasks grouped');
});

TestRunner.test('schedule: future task stays off today, due and overdue tasks carry over until complete', async () => {
  await seed([
    task('SFUT', { scheduled: dayKey(3) }),
    task('STODAY', { scheduled: dayKey(0) }),
    task('SLATE', { scheduled: dayKey(-4) }),
    task('SDONE', { scheduled: dayKey(-1), complete: true, status: 'complete' }),
    // Edited today but scheduled later: still not on today's list
    task('SEDIT', { scheduled: dayKey(1), lastModified: new Date() })
  ]);
  await appContext._reloadTodayData();

  TestRunner.assert(!listed('SFUT'), 'future task hidden from today');
  TestRunner.assert(!listed('SEDIT'), 'future task edited today still hidden');
  TestRunner.assert(listed('STODAY'), 'task scheduled today is listed');
  TestRunner.assert(listed('SLATE'), 'overdue scheduled task carries over');
  TestRunner.assert(!listed('SDONE'), 'completed task is not carried');
  TestRunner.assert(upcoming('SFUT') && upcoming('SEDIT'), 'future tasks shown as upcoming');
  TestRunner.assert(!upcoming('STODAY'), 'today\'s task is not upcoming');
  TestRunner.assertEquals(appContext.upcomingTasks.value[0].exid, 'SEDIT', 'upcoming sorted soonest first');
});

TestRunner.test('schedule: adding a task with a future t: puts it under Upcoming', async () => {
  const db = await seed();
  dispatch({ type: 'addTask', raw: `Plan launch #SADD t:${dayKey(2)}` });
  await wait(200);

  TestRunner.assert(!listed('SADD'), 'not on today\'s list');
  TestRunner.assert(upcoming('SADD'), 'listed as upcoming');
  const [stored] = await db.getTasksByExids(['SADD']);
  TestRunner.assertEquals(stored?.scheduled, dayKey(2), 'schedule stored');
  TestRunner.assertEquals(stored?.description, 'Plan launch', 't: removed from description');
});

TestRunner.test('schedule: rescheduling from task detail moves a task between today and upcoming', async () => {
  const db = await seed([task('SMOVE', { lastModified: new Date() })]);
  await appContext._reloadTodayData();
  TestRunner.assert(listed('SMOVE'), 'precondition: listed today');

  dispatch({ type: 'updateTask', exid: 'SMOVE', description: 'SMOVE', scheduled: dayKey(5) });
  await wait(200);
  TestRunner.assert(!listed('SMOVE'), 'moved off today');
  TestRunner.assert(upcoming('SMOVE'), 'moved to upcoming');

  dispatch({ type: 'updateTask', exid: 'SMOVE', description: 'SMOVE', scheduled: '' });
  await wait(200);
  TestRunner.assert(listed('SMOVE'), 'clearing the date brings it back today');
  TestRunner.assert(!upcoming('SMOVE'), 'no longer upcoming');
  const [stored] = await db.getTasksByExids(['SMOVE']);
  TestRunner.assertEquals(stored.scheduled, '', 'cleared in the DB');
});

TestRunner.test('schedule: updating other fields leaves the schedule alone', async () => {
  await seed([task('SKEEP', { scheduled: dayKey(0), lastModified: new Date() })]);
  await appContext._reloadTodayData();
  dispatch({ type: 'updateTask', exid: 'SKEEP', description: 'Renamed' });
  await wait();
  const updated = appContext.tasks.value.find(t => t.exid === 'SKEEP');
  TestRunner.assertEquals(updated.scheduled, dayKey(0), 'schedule kept when not given');
});

TestRunner.test('schedule: starting an upcoming task starts it today', async () => {
  const db = await seed([task('SSTART', { scheduled: dayKey(4) })]);
  await appContext._reloadTodayData();
  TestRunner.assert(upcoming('SSTART'), 'precondition: upcoming');

  dispatch({ type: 'startTask', exid: 'SSTART' });
  await wait(200);
  const started = appContext.tasks.value.find(t => t.exid === 'SSTART');
  TestRunner.assert(started, 'joins today\'s list');
  TestRunner.assertEquals(started.scheduled, dayKey(0), 'scheduled date moves to today');
  TestRunner.assert(!upcoming('SSTART'), 'no longer upcoming');
  const [stored] = await db.getTasksByExids(['SSTART']);
  TestRunner.assertEquals(stored.scheduled, dayKey(0), 'stored as today');

  dispatch({ type: 'stopTask', exid: 'SSTART' });
  await wait();
});

// In-memory stand-in for a FileSystemFileHandle (as in file-sync.test.js)
function fakeFile(text) {
  const file = { text, lastModified: 1 };
  file.handle = {
    queryPermission: async () => 'granted',
    getFile: async () => ({ lastModified: file.lastModified, text: async () => file.text }),
    createWritable: async () => {
      let buffer = '';
      return { write: async c => { buffer += c; }, close: async () => { file.text = buffer; file.lastModified++; } };
    }
  };
  return file;
}

async function withLinkedFiles(files, fn) {
  const override = () => ({
    upgrade() {},
    init: () => ({
      getFileHandle: async key => files[key] && { key, handle: files[key].handle, base: files[key].base },
      setFileSyncBase: async (key, base) => { if (files[key]) files[key].base = base; }
    })
  });
  TimesheetDB.modules.push(override);
  appContext._syncedBases = undefined;
  try { await fn(); } finally { TimesheetDB.modules.splice(TimesheetDB.modules.indexOf(override), 1); }
}

TestRunner.test('schedule: todo.txt lines scheduled later stay off today and stay in the file', async () => {
  await seed([task('SAPP', { scheduled: dayKey(6) })]);
  await appContext._reloadTodayData();
  const todo = fakeFile(`#SFILE Later work t:${dayKey(2)}\n#SNOW Now work t:${dayKey(0)}`);
  await withLinkedFiles({ todoFile: todo }, () => appContext.syncFiles());

  TestRunner.assert(!listed('SFILE'), 'future file task not on today\'s list');
  TestRunner.assert(upcoming('SFILE'), 'future file task is upcoming');
  TestRunner.assert(listed('SNOW'), 'file task scheduled today is listed');
  TestRunner.assert(todo.text.includes(`#SFILE Later work t:${dayKey(2)}`), `future line kept, got ${todo.text}`);
  TestRunner.assert(todo.text.includes(`t:${dayKey(6)}`) && todo.text.includes('#SAPP'), 'upcoming app task written to todo.txt');
});

TestRunner.test('schedule: task list shows upcoming tasks grouped by day and starts them', async () => {
  await import('../tasks/task-list.js');
  await seed([task('SUI1', { scheduled: dayKey(3), description: 'Third' }), task('SUI2', { scheduled: dayKey(1), description: 'First' })]);
  // Parsed (not createElement) so the constructor may add its children
  const wrap = document.createElement('div');
  appContext.append(wrap);
  wrap.innerHTML = '<task-list features="actions"></task-list>';
  const list = wrap.querySelector('task-list');
  await appContext._reloadTodayData();
  await wait();

  const upcomingEl = list.querySelector('[data-upcoming]');
  TestRunner.assert(!upcomingEl.hidden, 'upcoming section shown');
  const days = [...upcomingEl.querySelectorAll('[data-date]')].map(s => s.dataset.date);
  TestRunner.assertEquals(days.join(), `${dayKey(3)},${dayKey(1)}`, 'one section per day, furthest first');
  TestRunner.assert(!list.querySelector('[data-task-totals] [data-exid="SUI2"]'), 'not in today\'s list');

  upcomingEl.querySelector('[data-exid="SUI2"] button[name="start"]').click();
  await wait(200);
  TestRunner.assert(listed('SUI2'), 'start moves it to today');
  TestRunner.assertEquals(upcomingEl.querySelectorAll('[data-date]').length, 1, 'removed from upcoming');
  dispatch({ type: 'stopTask', exid: 'SUI2' });
  await wait();
  wrap.remove();
});

TestRunner.test('schedule: task detail shows and saves the scheduled date', async () => {
  await import('../tasks/task-detail.js');
  await seed([task('SDET', { lastModified: new Date() })]);
  await appContext._reloadTodayData();
  const detail = document.createElement('task-detail');
  appContext.append(detail);
  window.location.hash = '#task/SDET';
  window.dispatchEvent(new Event('hashchange'));
  await wait();

  const form = detail.querySelector('form');
  TestRunner.assertEquals(form.elements.scheduled.value, '', 'no schedule yet');
  form.elements.scheduled.value = dayKey(2);
  form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await wait(200);
  TestRunner.assert(upcoming('SDET') && !listed('SDET'), 'saved date moves it to upcoming');
  detail.remove();
  window.location.hash = '';
});

TestRunner.test('schedule: add form date pickers set scheduled and due', async () => {
  const db = await seed();
  const form = document.querySelector('task-list[features="add"] form[data-new-task]');
  form.elements.taskRaw.value = 'Picked dates #SPICK';
  form.elements.scheduled.value = dayKey(2);
  form.elements.due.value = dayKey(9);
  form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await wait(200);

  const [stored] = await db.getTasksByExids(['SPICK']);
  TestRunner.assertEquals(stored?.scheduled, dayKey(2), 'scheduled from picker');
  TestRunner.assertEquals(stored?.due, dayKey(9), 'due from picker');
  TestRunner.assert(upcoming('SPICK') && !listed('SPICK'), 'future pick goes to upcoming');
  TestRunner.assertEquals(form.elements.scheduled.value + form.elements.due.value, '', 'pickers cleared after add');
});

TestRunner.test('schedule: due: typed in the add box is kept', async () => {
  await seed();
  dispatch({ type: 'addTask', raw: `Typed due #SDUE due:${dayKey(5)}` });
  await wait(200);
  const added = appContext.tasks.value.find(t => t.exid === 'SDUE');
  TestRunner.assertEquals(added?.due, dayKey(5), 'due kept');
  TestRunner.assertEquals(added?.description, 'Typed due', 'due removed from description');
});

TestRunner.test('schedule: task detail due picker; non-ISO due stays editable as text', async () => {
  await import('../tasks/task-detail.js');
  await seed([task('SDD1', { lastModified: new Date(), due: '2026-12-30' }), task('SDD2', { lastModified: new Date(), due: 'friday' })]);
  await appContext._reloadTodayData();
  const detail = document.createElement('task-detail');
  appContext.append(detail);
  const open = async exid => { window.location.hash = `#task/${exid}`; window.dispatchEvent(new Event('hashchange')); await wait(); };
  const form = detail.querySelector('form');

  await open('SDD1');
  TestRunner.assertEquals(form.elements.due.type, 'date', 'date picker for ISO due');
  TestRunner.assertEquals(form.elements.due.value, '2026-12-30', 'due shown');
  await open('SDD2');
  TestRunner.assertEquals(form.elements.due.type, 'text', 'text field keeps non-ISO due');
  TestRunner.assertEquals(form.elements.due.value, 'friday', 'non-ISO due shown');
  detail.remove();
  window.location.hash = '';
});
