// Editing a project (name/due) and its tasks list from the project page (#project/<tag>)
// E2E (Playwright, pending): rename a project from its page and land on the renamed page;
// tick a member task done; add a task to the project; link an unassigned task by picking it in the add field.
import TimesheetDB from '../timesheetDb.js';
import { findProject } from '../utils/projects.js';
import '../projects/project-detail.js';
import '../tasks/task-detail.js';

const appContext = document.querySelector('app-context');
const wait = (ms = 200) => new Promise(r => setTimeout(r, ms));
const old = new Date(2020, 0, 1);

async function seed(tasks = []) {
    const db = await TimesheetDB();
    for (const task of await db.getAllTasksIncludingDeleted(1000)) await db.permanentlyDeleteTask(task.exid);
    for (const entry of await db.getAllEntries()) await db.permanentlyDeleteEntry(entry.id);
    for (const task of tasks) await db.addTask(task);
    appContext.tasks.value = [];
    appContext.todaysTasks.value = [];
    appContext.projectError.value = '';
    await appContext.refreshTaskLists();
}

const emit = (type, data) => appContext.dispatchEvent(new CustomEvent('updateState', { detail: { type, ...data }, bubbles: true }));
const stored = async (exid) => (await (await TimesheetDB()).getAllTasks()).find(t => t.exid === exid);

async function openProject(tag) {
    const detail = document.createElement('project-detail');
    appContext.append(detail);
    window.location.hash = `#project/${encodeURIComponent(tag)}`;
    window.dispatchEvent(new Event('hashchange'));
    await wait(300);
    return detail;
}

TestRunner.test('project edit: rename retags member, archived, owner and sub-project tasks', async () => {
    await seed([
        { exid: 'rn_owner', description: 'Old', projects: [], lastModified: old, metadata: { project: 'old_proj' } },
        { exid: 'rn_t1', description: 'Member', projects: ['old_proj', 'other'], lastModified: old },
        { exid: 'rn_t2', description: 'Archived', projects: ['old_proj'], archived: true, lastModified: old },
        { exid: 'rn_child', description: 'Child', projects: ['old_proj'], lastModified: old, metadata: { project: 'kid' } }
    ]);
    emit('updateProject', { tag: 'old_proj', name: 'New proj' });
    await wait(300);
    TestRunner.assertEquals((await stored('rn_owner')).metadata.project, 'New_proj', 'owner claims new tag');
    TestRunner.assertEquals((await stored('rn_t1')).projects.join(' '), 'New_proj other', 'member retagged, other tag kept');
    TestRunner.assertEquals((await stored('rn_t2')).projects.join(' '), 'New_proj', 'archived member retagged');
    TestRunner.assertEquals((await stored('rn_child')).projects.join(' '), 'New_proj', 'sub-project parent retagged');
    const project = findProject(appContext.projects.value, 'New_proj');
    TestRunner.assert(project, 'renamed project listed');
    TestRunner.assert(!findProject(appContext.projects.value, 'old_proj'), 'old tag gone');
    TestRunner.assert(project.children.some(c => c.tag === 'kid'), 'sub-project still nested');
});

TestRunner.test('project edit: renaming onto an existing tag is blocked', async () => {
    await seed([
        { exid: 'cl_t1', description: 'A', projects: ['alpha'], lastModified: old },
        { exid: 'cl_t2', description: 'B', projects: ['beta'], lastModified: old }
    ]);
    emit('updateProject', { tag: 'alpha', name: 'beta' });
    await wait(300);
    TestRunner.assertEquals((await stored('cl_t1')).projects.join(' '), 'alpha', 'nothing retagged');
    TestRunner.assert(appContext.projectError.value.includes('beta'), 'error explains the clash');
});

TestRunner.test('project edit: due on a tag-only project creates its project-task', async () => {
    await seed([{ exid: 'du_t1', description: 'Solo', projects: ['solo'], lastModified: old }]);
    emit('updateProject', { tag: 'solo', due: '2027-03-01' });
    await wait(300);
    TestRunner.assertEquals(findProject(appContext.projects.value, 'solo')?.due, '2027-03-01', 'due applied');
    TestRunner.assert(findProject(appContext.projects.value, 'solo')?.task, 'project-task created');
    emit('updateProject', { tag: 'solo', due: '2027-04-02' });
    await wait(300);
    TestRunner.assertEquals(findProject(appContext.projects.value, 'solo')?.due, '2027-04-02', 'existing owner updated');
});

TestRunner.test('project page: edit form renames and follows the new tag', async () => {
    await seed([
        { exid: 'pf_owner', description: 'Site', projects: [], due: '2027-01-10', lastModified: old, metadata: { project: 'site' } },
        { exid: 'pf_t1', description: 'Page', projects: ['site'], lastModified: old }
    ]);
    const detail = await openProject('site');
    const form = detail.querySelector('form[data-edit]');
    TestRunner.assertEquals(form.elements.name.value, 'site', 'name prefilled');
    TestRunner.assertEquals(form.elements.due.value, '2027-01-10', 'due prefilled');
    form.elements.name.value = 'web site';
    form.elements.due.value = '2027-02-20';
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await wait(400);
    TestRunner.assertEquals(window.location.hash, '#project/web_site', 'navigated to renamed project');
    TestRunner.assertEquals((await stored('pf_owner')).due, '2027-02-20', 'due saved');
    TestRunner.assertEquals((await stored('pf_t1')).projects.join(' '), 'web_site');

    form.elements.name.value = 'blocked';
    appContext.projectError.value = 'A project named "blocked" already exists.';
    await wait(50);
    TestRunner.assert(!detail.querySelector('[data-error]').hidden, 'error shown');
    detail.remove();
    window.location.hash = '';
});

TestRunner.test('project page: tasks list toggles status, links every task, adds and links tasks', async () => {
    await seed([
        { exid: 'tl_owner', description: 'App', projects: [], lastModified: old, metadata: { project: 'app' } },
        { exid: 'tl_t1', description: 'Archived member', projects: ['app'], archived: true, lastModified: old },
        { exid: 'tl_free', description: 'Unassigned', projects: [], lastModified: old },
        { exid: 'tl_other', description: 'Elsewhere', projects: ['zzz'], lastModified: old },
        { exid: 'tl_done', description: 'Done free', projects: [], complete: true, status: 'complete', lastModified: old }
    ]);
    const detail = await openProject('app');
    const row = detail.querySelector('[data-tasks] li[data-exid="tl_t1"]');
    TestRunner.assert(row, 'member listed');
    TestRunner.assertEquals(row.querySelector('a').getAttribute('href'), '#task/tl_t1', 'archived member links to task detail');

    const checkbox = row.querySelector('input[name="complete"]');
    checkbox.checked = true;
    checkbox.dispatchEvent(new Event('change', { bubbles: true }));
    await wait(300);
    TestRunner.assertEquals((await stored('tl_t1')).status, 'complete', 'off-today task completed in DB');
    TestRunner.assert(!appContext.tasks.value.some(t => t.exid === 'tl_t1'), 'not pulled onto today');

    // Add field suggests tasks to link: unassigned first, then other projects'; no completed or member tasks
    const linkForm = detail.querySelector('form[data-add-task]');
    const values = [...detail.querySelectorAll(`#${linkForm.elements.description.getAttribute('list')} option`)].map(o => o.value);
    TestRunner.assertEquals(values.join(','), 'Unassigned #tl_free,Elsewhere #tl_other', 'suggestion order and filtering');
    linkForm.elements.description.value = 'Unassigned #tl_free';
    linkForm.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await wait(300);
    TestRunner.assert(!appContext.tasks.value.some(t => t.description === 'Unassigned #tl_free'), 'no new task created');
    TestRunner.assertEquals((await stored('tl_free')).projects.join(' '), 'app', 'linked to project');
    TestRunner.assert(detail.querySelector('[data-tasks] li[data-exid="tl_free"]'), 'linked task listed');

    const add = detail.querySelector('form[data-add-task]');
    add.elements.description.value = 'Brand new';
    add.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await wait(300);
    const added = appContext.tasks.value.find(t => t.description === 'Brand new');
    TestRunner.assert(added, 'new task on today');
    TestRunner.assertEquals(added.projects.join(' '), 'app', 'new task tagged with project');
    TestRunner.assert([...detail.querySelectorAll('[data-tasks] li')].some(li => li.textContent.includes('Brand new')), 'new task listed');
    detail.remove();
    window.location.hash = '';
});

TestRunner.test('task detail: loads a task that is not held in memory', async () => {
    await seed([{ exid: 'ld_t1', description: 'Old archived', projects: ['x'], archived: true, lastModified: old }]);
    appContext.allTasksWithDeleted.value = appContext.allTasksWithDeleted.value.filter(t => t.exid !== 'ld_t1');
    const taskDetail = document.createElement('task-detail');
    appContext.append(taskDetail);
    window.location.hash = '#task/ld_t1';
    window.dispatchEvent(new Event('hashchange'));
    await wait(300);
    const form = taskDetail.querySelector('form');
    TestRunner.assert(!form.hidden, 'task found after loading');
    TestRunner.assertEquals(form.elements.description.value, 'Old archived');
    taskDetail.remove();
    window.location.hash = '';
});

TestRunner.test('task detail: Back and Save return to the project page it was opened from', async () => {
    await seed([{ exid: 'rt_t1', description: 'Member', projects: ['ret'], lastModified: old }]);
    const taskDetail = document.createElement('task-detail');
    appContext.append(taskDetail);
    window.location.hash = '#project/ret';
    window.dispatchEvent(new Event('hashchange'));
    window.location.hash = '#task/rt_t1';
    window.dispatchEvent(new Event('hashchange'));
    await wait(300);
    TestRunner.assertEquals(taskDetail.querySelector('.task-detail__back').getAttribute('href'), '#project/ret', 'Back points to project');
    const form = taskDetail.querySelector('form');
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await wait();
    TestRunner.assertEquals(window.location.hash, '#project/ret', 'Save returns to project');
    taskDetail.remove();
    window.location.hash = '';
});
