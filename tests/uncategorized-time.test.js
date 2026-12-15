// Uncategorized time: entries logged on a project-task itself. Shown split in project totals,
// movable to member tasks from the project page (and via the timeline's task datalist).
import TimesheetDB from '../timesheetDb.js';
import { buildProjects, findProject } from '../utils/projects.js';
import '../projects/project-detail.js';
import '../timeline/timesheet.js';

const appContext = document.querySelector('app-context');
const wait = (ms = 200) => new Promise(r => setTimeout(r, ms));
const emit = (type, data = {}) => appContext.dispatchEvent(new CustomEvent('updateState', { detail: { type, ...data } }));

function pastEntry(id, task, hours, daysAgo = 2) {
    const start = new Date();
    start.setDate(start.getDate() - daysAgo);
    start.setHours(9, 0, 0, 0);
    return { id, task, annotation: 'work', start, end: new Date(start.getTime() + hours * 3600000) };
}

async function seed({ tasks = [], entries = [] }) {
    const db = await TimesheetDB();
    for (const task of await db.getAllTasksIncludingDeleted(1000)) await db.permanentlyDeleteTask(task.exid);
    for (const entry of await db.getAllEntries()) await db.permanentlyDeleteEntry(entry.id);
    for (const task of tasks) await db.addTask({ lastModified: new Date(2020, 0, 1), ...task });
    for (const entry of entries) await db.addEntry(entry);
    appContext.tasks.value = [];
    appContext.entries.value = [];
    appContext.newEntry.value = {};
    await appContext.refreshTaskLists();
}

const uncTasks = [
    { exid: 'unc_p', description: 'Project', projects: [], metadata: { project: 'unc_p' } },
    { exid: 'unc_a', description: 'Member A', projects: ['unc_p'] },
    { exid: 'unc_b', description: 'Member B', projects: ['unc_p'] }
];

TestRunner.test('uncategorized: project-task hours split out of project totals', async () => {
    const projects = buildProjects([
        { exid: 'parent', metadata: { project: 'parent' } },
        { exid: 'child', projects: ['parent'], metadata: { project: 'child' } },
        { exid: 'm1', projects: ['child'] }
    ], { parent: 0.5, child: 1.5, m1: 2 });
    const child = findProject(projects, 'child');
    TestRunner.assertEquals(child.hours, 3.5, 'total includes project-task hours');
    TestRunner.assertEquals(child.uncategorized, 1.5, 'project-task hours are uncategorized');
    const parent = findProject(projects, 'parent');
    TestRunner.assertEquals(parent.hours, 4, 'parent total rolls up');
    TestRunner.assertEquals(parent.uncategorized, 2, 'uncategorized rolls up from children');
});

TestRunner.test('uncategorized: entry reassigned to a member keeps project total', async () => {
    await seed({ tasks: uncTasks, entries: [pastEntry(9101, 'unc_p', 1.5), pastEntry(9102, 'unc_a', 1, 3)] });
    emit('loadProjects');
    emit('loadProjectEntries', { tag: 'unc_p' });
    await wait(300);
    TestRunner.assertEquals(appContext.projectEntries.value.map(e => e.id).join(), '9101', 'project-task entries loaded');
    const before = findProject(appContext.projects.value, 'unc_p');
    TestRunner.assertEquals(before.uncategorized, 1.5);
    TestRunner.assertEquals(before.hours, 2.5);

    emit('reassignEntry', { id: 9101, task: 'unc_b' });
    await wait(400);
    const moved = (await (await TimesheetDB()).getAllEntries()).find(e => e.id === 9101);
    TestRunner.assertEquals(moved.task, 'unc_b', 'entry moved in DB');
    const after = findProject(appContext.projects.value, 'unc_p');
    TestRunner.assertEquals(after.uncategorized, 0, 'nothing left uncategorized');
    TestRunner.assertEquals(after.hours, 2.5, 'project total unchanged');
    TestRunner.assertEquals(appContext.projectEntries.value.length, 0, 'uncategorized list refreshed');
});

TestRunner.test('uncategorized: project page shows split and moves entries', async () => {
    await seed({ tasks: uncTasks, entries: [pastEntry(9201, 'unc_p', 1.5)] });
    const detail = document.createElement('project-detail');
    appContext.append(detail);
    window.location.hash = '#project/unc_p';
    window.dispatchEvent(new Event('hashchange'));
    await wait(400);
    TestRunner.assert(detail.querySelector('[data-stat="hours"]').textContent.includes('1.5h uncategorized'), 'split shown');
    const section = detail.querySelector('[data-uncategorized]');
    TestRunner.assert(!section.hidden, 'uncategorized section shown');
    const select = section.querySelector('li[data-entry="9201"] select');
    TestRunner.assert(select, 'entry listed with a task picker');
    const options = [...select.options].map(o => o.value).filter(Boolean);
    TestRunner.assertEquals(options.join(), 'unc_a,unc_b', 'member tasks offered');

    select.value = 'unc_a';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await wait(500);
    const moved = (await (await TimesheetDB()).getAllEntries()).find(e => e.id === 9201);
    TestRunner.assertEquals(moved.task, 'unc_a', 'entry moved');
    TestRunner.assert(section.hidden, 'section hidden once empty');
    TestRunner.assert(!detail.querySelector('[data-stat="hours"]').textContent.includes('uncategorized'), 'split gone');
    detail.remove();
    window.location.hash = '';
});

TestRunner.test('uncategorized: play button on project page times the project-task', async () => {
    await seed({ tasks: uncTasks });
    const detail = document.createElement('project-detail');
    appContext.append(detail);
    window.location.hash = '#project/unc_p';
    window.dispatchEvent(new Event('hashchange'));
    await wait(400);
    detail.querySelector('[data-timer] [name="start"]').click();
    await wait(300);
    TestRunner.assertEquals(appContext.newEntry.value.task, 'unc_p', 'timing the project-task');
    const running = appContext.tasks.value.find(t => t.exid === 'unc_p');
    TestRunner.assertEquals(running?.timingState, 'start', 'project-task on today list while timing');
    TestRunner.assert(detail.querySelector('[data-timer] [name="start"]').hidden, 'start hidden while timing');
    detail.querySelector('[data-timer] [name="stop"]').click();
    await wait(300);
    TestRunner.assert(appContext.entries.value.some(e => e.task === 'unc_p'), 'entry logged on project-task');
    TestRunner.assert(!appContext.newEntry.value.start, 'timer stopped');
    detail.remove();
    appContext.entries.value = [];
    appContext.tasks.value = [];
    window.location.hash = '';
});

TestRunner.test('timeline: entry task field suggests today, recent, then project-tasks', async () => {
    await seed({ tasks: [
        ...uncTasks,
        { exid: 'tl_recent', description: 'Recent', projects: [], lastModified: new Date(2021, 0, 1) }
    ] });
    appContext.tasks.value = [{ exid: 'tl_today', description: 'Today' }];
    // Parsed markup: the component builds its children in its constructor
    const holder = document.createElement('div');
    appContext.append(holder);
    holder.innerHTML = '<time-sheet></time-sheet>';
    const sheet = holder.firstElementChild;
    await wait();
    await wait();
    const datalist = sheet.querySelector('datalist#entryTasks');
    TestRunner.assert(datalist, 'datalist restored');
    TestRunner.assertEquals(sheet.querySelector('[data-new="entry"] [name="task"]').getAttribute('list'), 'entryTasks', 'new entry field uses it');
    const values = [...datalist.options].map(o => o.value);
    TestRunner.assertEquals(values[0], 'tl_today', 'today first');
    TestRunner.assert(values.includes('tl_recent'), 'recent tasks included');
    TestRunner.assertEquals(values.at(-1), 'unc_p', 'project-tasks last');
    TestRunner.assert(values.indexOf('tl_recent') < values.indexOf('unc_p'), 'recent before project-tasks');
    holder.remove();
    appContext.tasks.value = [];
});

TestRunner.test('uncategorized: project page uses the owning task when its exid differs from the tag', async () => {
    await seed({
        tasks: [
            { exid: 'T42', description: 'some webapp project', projects: [], metadata: { project: 'web-26' } },
            { exid: 'T43', description: 'some task', projects: ['web-26'] }
        ],
        entries: [pastEntry(9301, 'T42', 1)]
    });
    const detail = document.createElement('project-detail');
    appContext.append(detail);
    window.location.hash = '#project/web-26';
    window.dispatchEvent(new Event('hashchange'));
    await wait(400);
    TestRunner.assert(detail.querySelector('[data-uncategorized] li[data-entry="9301"]'), 'owner entries listed');
    TestRunner.assertEquals(detail.querySelector('[data-dedicated] a')?.getAttribute('href'), '#task/T42', 'edit link uses owner exid');
    detail.querySelector('[data-timer] [name="start"]').click();
    await wait(300);
    TestRunner.assertEquals(appContext.newEntry.value.task, 'T42', 'timer logs to the owning task');
    detail.querySelector('[data-timer] [name="stop"]').click();
    await wait(300);
    detail.remove();
    appContext.entries.value = [];
    appContext.tasks.value = [];
    window.location.hash = '';
});
