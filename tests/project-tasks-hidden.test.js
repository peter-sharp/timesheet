// Project-tasks (task whose exid matches a +project tag) are hidden from the task list rows;
// +tag labels link to the project page; search lists projects separately; add form has a Project field.
import TimesheetDB from '../timesheetDb.js';
import '../tasks/task-list.js';

const appContext = document.querySelector('app-context');
const wait = (ms = 150) => new Promise(r => setTimeout(r, ms));
const list = () => document.querySelector('task-list');
const rowExids = () => [...list().querySelectorAll('[data-task-totals] > [data-exid]')].map(li => li.dataset.exid);

async function seed(tasks = []) {
    const db = await TimesheetDB();
    for (const task of await db.getAllTasksIncludingDeleted(1000)) await db.permanentlyDeleteTask(task.exid);
    appContext.filterQuery.value = '';
    appContext.tasks.value = tasks;
    await wait();
}

const projectTask = { exid: 'webapp', description: 'Build the web app', projects: [], metadata: { project: 'webapp' } };
const member = { exid: 'T1', description: 'Login page', projects: ['webapp', 'client_portal'] };

TestRunner.test('project-tasks: project-task rows are hidden, members shown', async () => {
    await seed([projectTask, member, { exid: 'T2', description: 'Loose task' }]);
    TestRunner.assert(appContext.projectTags.value.includes('webapp'), 'projectTags signal should include webapp');
    const exids = rowExids();
    TestRunner.assert(!exids.includes('webapp'), 'project-task row should be hidden');
    TestRunner.assert(exids.includes('T1') && exids.includes('T2'), 'other tasks should be listed');
});

TestRunner.test('project-tasks: unmarked task whose exid matches a +tag stays visible', async () => {
    await seed([{ exid: 'webapp', description: 'Not marked', projects: [] }, member]);
    TestRunner.assert(rowExids().includes('webapp'), 'only tasks owning a tag (project:<tag>) are hidden');
    await seed([]);
});

TestRunner.test('project-tasks: owner with a different exid is hidden; duplicate claim stays visible', async () => {
    await seed([
        { exid: 'T42', description: 'some webapp project', projects: [], creationDate: new Date(2026, 0, 1), metadata: { project: 'webapp-2026' } },
        { exid: 'T44', description: 'second claim', projects: [], creationDate: new Date(2026, 0, 2), metadata: { project: 'webapp-2026' } },
        { exid: 'T43', description: 'some task', projects: ['webapp-2026'] }
    ]);
    const exids = rowExids();
    TestRunner.assert(!exids.includes('T42'), 'owning project-task hidden');
    TestRunner.assert(exids.includes('T44'), 'duplicate claim shown as a plain task');
    const link = list().querySelector('[data-exid="T43"] [data-project] a');
    TestRunner.assertEquals(link.getAttribute('href'), '#project/webapp-2026', 'member links to the tag');
    await seed([]);
});

TestRunner.test('project-tasks: running project-task stays visible', async () => {
    await seed([{ ...projectTask, timingState: 'start' }, member]);
    TestRunner.assert(rowExids().includes('webapp'), 'a timing project-task should stay visible');
    await seed([]);
});

TestRunner.test('project-tasks: +tag label links to the project page', async () => {
    await seed([projectTask, member, { exid: 'T3', description: 'No project' }]);
    const links = [...list().querySelectorAll('[data-exid="T1"] [data-project] a')];
    TestRunner.assertEquals(links.length, 2, 'one link per +tag');
    TestRunner.assertEquals(links[0].getAttribute('href'), '#project/webapp');
    TestRunner.assertEquals(links[1].getAttribute('href'), '#project/client_portal');
    TestRunner.assertEquals(links[1].textContent, '+client portal');
    const empty = list().querySelector('[data-exid="T3"] [data-project]');
    TestRunner.assertEquals(empty.children.length, 0, 'no links when task has no project');
});

TestRunner.test('project-tasks: search lists matching projects separately', async () => {
    await seed([projectTask, member]);
    appContext.filterQuery.value = 'p';
    await wait();
    const results = list().querySelector('[data-search-results]');
    const project = results.querySelector('[data-project-result="webapp"]');
    TestRunner.assert(project, 'project should be listed in search results');
    TestRunner.assertEquals(project.querySelector('a').getAttribute('href'), '#project/webapp');
    const rows = [...results.querySelectorAll('li[data-exid]')].map(li => li.dataset.exid);
    TestRunner.assert(!rows.includes('webapp'), 'project-task should not appear as a task row');
    TestRunner.assert(rows.includes('T1'), 'member matching +project should still be listed');

    // Choosing the project fills the Project field instead of adding/timing it; a second choice appends
    project.querySelector('button').click();
    const form = list().querySelector('[data-new-task]');
    TestRunner.assertEquals(form.elements.project.value, 'webapp', 'Project field should be filled');
    results.querySelector('[data-project-result="client_portal"] button')?.click();
    TestRunner.assertEquals(form.elements.project.value, '+webapp +client_portal', 'second project appended');
    TestRunner.assertEquals(appContext.tasks.value.some(t => t.exid === 'webapp' && t.timingState === 'start'), false, 'project-task not started');
    TestRunner.assert(form.querySelector('details').open, 'More info should open');
    form.elements.project.value = '';
    form.querySelector('details').open = false;
    appContext.filterQuery.value = '';
    await wait();
});

TestRunner.test('project-tasks: add form Project field suggests projects and tags new task', async () => {
    await seed([projectTask, member]);
    const form = list().querySelector('[data-new-task]');
    const options = [...form.querySelectorAll('datalist option')].map(o => o.value);
    TestRunner.assert(options.includes('webapp'), 'Project datalist should suggest webapp');

    form.elements.taskRaw.value = 'Signup page #T9';
    form.elements.project.value = '+webapp +client_portal';
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await wait();
    const added = appContext.tasks.value.find(t => t.exid === 'T9');
    TestRunner.assert(added, 'task should be added');
    TestRunner.assertEquals(JSON.stringify(added.projects), JSON.stringify(['webapp', 'client_portal']), 'projects from field should be applied');
    TestRunner.assertEquals(form.elements.project.value, '', 'Project field should reset');
    await seed([]);
});
