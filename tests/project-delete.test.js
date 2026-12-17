// Deleting a project from its page (#project/<tag>)
// E2E (Playwright, pending): open a project, click Delete project, confirm, land on #projects with
// the project gone, members still listed as plain tasks, sub-projects shown at top level.
import TimesheetDB from '../timesheetDb.js';
import { findProject } from '../utils/projects.js';
import '../projects/project-detail.js';

const appContext = document.querySelector('app-context');
const wait = (ms = 200) => new Promise(r => setTimeout(r, ms));
const old = new Date(2020, 0, 1);

async function seed(tasks = [], entries = []) {
    const db = await TimesheetDB();
    for (const task of await db.getAllTasksIncludingDeleted(1000)) await db.permanentlyDeleteTask(task.exid);
    for (const entry of await db.getAllEntries()) await db.permanentlyDeleteEntry(entry.id);
    for (const task of tasks) await db.addTask(task);
    for (const entry of entries) await db.addEntry(entry);
    appContext.tasks.value = [];
    appContext.todaysTasks.value = [];
    await appContext.refreshTaskLists();
}

const emit = (type, data) => appContext.dispatchEvent(new CustomEvent('updateState', { detail: { type, ...data }, bubbles: true }));
const storedAny = async (exid) => (await (await TimesheetDB()).getAllTasksIncludingDeleted(1000)).find(t => t.exid === exid);

const fixture = () => [
    { exid: 'dp_owner', description: 'Doomed', projects: ['parent_p'], lastModified: old, metadata: { project: 'doomed' } },
    { exid: 'dp_t1', description: 'Member', projects: ['doomed', 'other'], lastModified: old },
    { exid: 'dp_t2', description: 'Archived member', projects: ['doomed'], archived: true, lastModified: old },
    { exid: 'dp_child', description: 'Child', projects: ['doomed'], lastModified: old, metadata: { project: 'kid' } },
    { exid: 'dp_kidtask', description: 'Kid task', projects: ['kid'], lastModified: old }
];

TestRunner.test('project delete: untags members, soft-deletes project-task, promotes sub-projects', async () => {
    await seed(fixture(), [{ task: 'dp_owner', start: new Date(2020, 0, 1, 9), end: new Date(2020, 0, 1, 10), annotation: '' }]);
    emit('deleteProject', { tag: 'doomed' });
    await wait(300);
    TestRunner.assertEquals((await storedAny('dp_t1')).projects.join(' '), 'other', 'member untagged, other tag kept');
    TestRunner.assertEquals((await storedAny('dp_t2')).projects.join(' '), '', 'archived member untagged');
    TestRunner.assert(!(await storedAny('dp_t2')).deleted, 'member not deleted');
    TestRunner.assert((await storedAny('dp_owner')).deleted, 'project-task soft-deleted');
    const child = await storedAny('dp_child');
    TestRunner.assertEquals(child.projects.join(' '), '', 'sub-project parent tag removed');
    TestRunner.assertEquals(child.metadata.project, 'kid', 'sub-project still a project');
    const entries = await (await TimesheetDB()).getAllEntries();
    TestRunner.assert(entries.some(e => e.task === 'dp_owner'), 'project-task entries kept');
    TestRunner.assert(!findProject(appContext.projects.value, 'doomed'), 'project gone');
    TestRunner.assert(appContext.projects.value.some(p => p.tag === 'kid'), 'sub-project at top level');
});

TestRunner.test('project delete: project-task on today list is deleted', async () => {
    await seed([{ exid: 'dt_owner', description: 'Today proj', projects: [], lastModified: new Date(), metadata: { project: 'todayp' } },
        { exid: 'dt_t1', description: 'M', projects: ['todayp'], lastModified: new Date() }]);
    appContext.tasks.value = await (await TimesheetDB()).getAllTasks();
    emit('deleteProject', { tag: 'todayp' });
    await wait(300);
    TestRunner.assert(!appContext.tasks.value.some(t => t.exid === 'dt_owner'), 'removed from today');
    TestRunner.assert((await storedAny('dt_owner')).deleted, 'soft-deleted in DB');
    TestRunner.assertEquals(appContext.tasks.value.find(t => t.exid === 'dt_t1').projects.join(' '), '', 'today member untagged');
});

TestRunner.test('project page: delete button confirms then returns to projects', async () => {
    await seed(fixture());
    const detail = document.createElement('project-detail');
    appContext.append(detail);
    window.location.hash = '#project/doomed';
    window.dispatchEvent(new Event('hashchange'));
    await wait(300);
    const btn = detail.querySelector('button[name="deleteProject"]');
    TestRunner.assert(btn, 'delete button shown');
    const realConfirm = window.confirm;
    window.confirm = () => false;
    btn.click();
    await wait(200);
    TestRunner.assert(!(await storedAny('dp_owner')).deleted, 'cancel keeps project');
    window.confirm = () => true;
    btn.click();
    await wait(400);
    window.confirm = realConfirm;
    TestRunner.assert((await storedAny('dp_owner')).deleted, 'confirm deletes project');
    TestRunner.assertEquals(window.location.hash, '#projects', 'navigated to projects');
    detail.remove();
});
