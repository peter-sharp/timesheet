// Projects view: derivation rules (utils/projects.js) and the projects timeline / detail pages
import TimesheetDB from '../timesheetDb.js';
import { buildProjects, groupProjectsByMonth, findProject, projectName, projectOptions, parseProjectInput, projectInputValue, projectOwners } from '../utils/projects.js';
import { lineToTask, taskToLine } from '../todoTxtFormat.js';
import '../projects/projects-page.js';
import '../projects/project-detail.js';

const appContext = document.querySelector('app-context');
const wait = (ms = 150) => new Promise(r => setTimeout(r, ms));

// YYYY-MM-DD `months` from now (day 15 keeps it mid-month)
function dueIn(months) {
    const d = new Date();
    d.setDate(15);
    d.setMonth(d.getMonth() + months);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-15`;
}

async function seed({ tasks = [], entries = [] }) {
    const db = await TimesheetDB();
    for (const task of await db.getAllTasks()) await db.permanentlyDeleteTask(task.exid);
    for await (const task of db.getDeletedTasks()) await db.permanentlyDeleteTask(task.exid);
    for (const entry of await db.getAllEntries()) await db.permanentlyDeleteEntry(entry.id);
    for (const task of tasks) await db.addTask(task);
    for (const entry of entries) await db.addEntry(entry);
}

function hoursEntry(id, task, hours, daysAgo = 1) {
    const start = new Date();
    start.setDate(start.getDate() - daysAgo);
    start.setHours(9, 0, 0, 0);
    return { id, task, start, end: new Date(start.getTime() + hours * 3600000) };
}

// ── Derivation ───────────────────────────────────────────────────────────────

TestRunner.test('projects: name strips dashes and underscores', async () => {
    TestRunner.assertEquals(projectName('web_app-v2'), 'web app v2');
    TestRunner.assertEquals(projectName('NCBOA_-_test'), 'NCBOA test');
});

TestRunner.test('projects: todo.txt line with several +tags keeps every project', async () => {
    const task = lineToTask('#m1 Ship it +site +mobile @work +site due:2026-02-01');
    TestRunner.assertEquals(task.projects.join(' '), 'site mobile', 'all tags parsed, deduped');
    TestRunner.assertEquals(task.description, 'Ship it', 'tags removed from description');
    TestRunner.assertEquals(lineToTask('C++ refactor +a').projects.join(), 'a', 'mid-word + is not a tag');
    TestRunner.assertEquals(taskToLine(task), '#m1 Ship it +site +mobile @work due:2026-02-01', 'round-trips');
    TestRunner.assertEquals(taskToLine({ exid: 'L', description: 'Legacy', project: 'old' }), '#L Legacy +old', 'legacy project field');
});

TestRunner.test('projects: a task with several projects counts in each', async () => {
    const projects = buildProjects([
        { exid: 'a', projects: ['site', 'mobile'], complete: true },
        { exid: 'b', projects: ['site'] },
        { exid: 'c', project: 'mobile' }
    ]);
    TestRunner.assertEquals(findProject(projects, 'site').count, 2);
    TestRunner.assertEquals(findProject(projects, 'mobile').count, 2, 'legacy project field still counted');
    TestRunner.assertEquals(findProject(projects, 'mobile').done, 1);
});

TestRunner.test('projects: due defaults to the day after the project was entered', async () => {
    const projects = buildProjects([
        { exid: 'a', projects: ['late'], creationDate: new Date(2026, 4, 10, 15) },
        { exid: 'b', projects: ['late'], creationDate: new Date(2026, 4, 12) },
        { exid: 'c', projects: ['dated'], creationDate: new Date(2026, 4, 10), due: '2026-09-01' },
        { exid: 'empty', creationDate: new Date(2026, 11, 31, 9), metadata: { project: 'empty' } }
    ]);
    TestRunner.assertEquals(findProject(projects, 'late').due, '2026-05-11', 'earliest task creation + 1 day');
    TestRunner.assertEquals(findProject(projects, 'empty').due, '2027-01-01', 'project-task created + 1 day');
    TestRunner.assertEquals(findProject(projects, 'dated').due, '2026-09-01', 'explicit due wins');
});

TestRunner.test('projects: project field input accepts several +tags', async () => {
    TestRunner.assertEquals(parseProjectInput('+a +b').join(' '), 'a b');
    TestRunner.assertEquals(parseProjectInput('my proj').join(' '), 'my_proj', 'plain text is one project');
    TestRunner.assertEquals(parseProjectInput('').length, 0);
    TestRunner.assertEquals(projectInputValue({ projects: ['a', 'b'] }), '+a +b');
    TestRunner.assertEquals(projectInputValue({ projects: ['a'] }), 'a');
});

TestRunner.test('projects: progress, estimate, hours and due derive from tasks', async () => {
    const [project] = buildProjects([
        { exid: 'a', project: 'site', complete: true, estimate: '2', due: '2026-01-10' },
        { exid: 'b', project: 'site', estimate: '3', due: '2026-03-01' },
        { exid: 'c', project: 'site', status: 'complete' },
        { exid: 'd', project: 'site' }
    ], { a: 1.5, b: 0.5 });
    TestRunner.assertEquals(project.name, 'site');
    TestRunner.assertEquals(project.count, 4);
    TestRunner.assertEquals(project.done, 2);
    TestRunner.assertEquals(project.progress, 0.5);
    TestRunner.assertEquals(Math.round(project.estimate * 10) / 10, 6.6, 'unset estimates use default 0.8');
    TestRunner.assertEquals(project.hours, 2);
    TestRunner.assertEquals(project.due, '2026-03-01', 'furthest future due date');
    TestRunner.assertEquals(project.task, null, 'no dedicated task');
});

TestRunner.test('projects: dedicated task overrides due and nests under its parent', async () => {
    const projects = buildProjects([
        { exid: 'app', project: 'client', due: '2026-12-31', metadata: { project: 'app' } },
        { exid: 'x', project: 'app', due: '2026-02-01', complete: true },
        { exid: 'y', project: 'app' },
        { exid: 'z', project: 'client', due: '2026-05-01' }
    ], { app: 1, x: 2, z: 4 }, { x: new Date(2026, 1, 3), z: new Date(2026, 4, 2) });
    TestRunner.assertEquals(projects.length, 1, 'only top-level project returned');
    const [client] = projects;
    TestRunner.assertEquals(client.tag, 'client');
    TestRunner.assertEquals(client.children.length, 1);
    const app = client.children[0];
    TestRunner.assertEquals(app.task.exid, 'app');
    TestRunner.assertEquals(app.parent, 'client');
    TestRunner.assertEquals(app.due, '2026-12-31', 'dedicated task due wins');
    TestRunner.assertEquals(app.count, 2);
    TestRunner.assertEquals(app.hours, 3, 'includes dedicated task hours');
    TestRunner.assertEquals(client.tasks.length, 1, 'child dedicated task not a member of parent');
    TestRunner.assertEquals(client.count, 3, 'rolled up from child');
    TestRunner.assertEquals(client.done, 1);
    TestRunner.assertEquals(client.hours, 7);
    TestRunner.assertEquals(client.due, '2026-12-31', 'furthest due includes children');
    TestRunner.assertEquals(app.lastEntry.getTime(), new Date(2026, 1, 3).getTime(), 'last entry of child');
    TestRunner.assertEquals(client.lastEntry.getTime(), new Date(2026, 4, 2).getTime(), 'last entry incl. children');
    TestRunner.assertEquals(buildProjects([{ exid: 'q', project: 'quiet' }])[0].lastEntry, null, 'no entries');
    TestRunner.assertEquals(findProject(projects, 'app'), app, 'findProject searches nested');
});

TestRunner.test('projects: parent cycles do not loop or drop projects', async () => {
    const projects = buildProjects([
        { exid: 'p1', project: 'p2', metadata: { project: 'p1' } },
        { exid: 'p2', project: 'p1', metadata: { project: 'p2' } },
        { exid: 't', project: 'p1' }
    ]);
    TestRunner.assertEquals(projects.length, 1);
    TestRunner.assert(findProject(projects, 'p1') && findProject(projects, 'p2'), 'both projects reachable');
});

TestRunner.test('projects: grouped by month within ±3 months, rest paged', async () => {
    const now = new Date(2026, 5, 15);
    const projects = [
        { tag: 'none', due: '', lastEntry: new Date(2026, 5, 1) },
        { tag: 'stale', due: '', lastEntry: new Date(2025, 10, 1) },
        { tag: 'idle', due: '' },
        { tag: 'past', due: '2026-03-02' },
        { tag: 'now', due: '2026-06-20' },
        { tag: 'soon', due: '2026-09-30' },
        { tag: 'far', due: '2027-01-05' },
        { tag: 'old', due: '2025-12-31' }
    ];
    const current = groupProjectsByMonth(projects, { now });
    TestRunner.assertEquals(current.undated.map(p => p.tag).join(), 'none', 'stale/no-entry undated excluded');
    TestRunner.assertEquals(current.months.map(m => m.key).join(), '2026-03,2026-06,2026-09');
    TestRunner.assert(current.hasEarlier && current.hasLater, 'paging flags');
    const later = groupProjectsByMonth(projects, { now, offset: 1 });
    TestRunner.assertEquals(later.months.map(m => m.projects[0].tag).join(), 'far');
    TestRunner.assertEquals(later.undated.length, 0, 'undated last entry outside window excluded');
    TestRunner.assert(!later.hasLater && later.hasEarlier);
    const earlier = groupProjectsByMonth(projects, { now, offset: -1 });
    TestRunner.assertEquals(earlier.months.map(m => m.projects[0].tag).join(), 'old');
    TestRunner.assertEquals(earlier.undated.map(p => p.tag).join(), 'stale', 'undated shown in window of its last entry');
});

// ── Pages ────────────────────────────────────────────────────────────────────

TestRunner.test('projects page: shows timeline, undated group, paging and detail', async () => {
    await seed({
        tasks: [
            { exid: 'pv1', description: 'Design', project: 'pv_site', due: dueIn(1), complete: true, estimate: '2' },
            { exid: 'pv2', description: 'Build', project: 'pv_site', estimate: '3' },
            { exid: 'pv_sub', description: 'Sub project task', project: 'pv_site', due: dueIn(2), metadata: { project: 'pv_sub' } },
            { exid: 'pv3', description: 'Sub work', project: 'pv_sub' },
            { exid: 'pv4', description: 'Loose', project: 'pv-misc' },
            { exid: 'pv6', description: 'Abandoned', project: 'pv_stale' },
            { exid: 'pv5', description: 'Way later', project: 'pv_future', due: dueIn(8), archived: true }
        ],
        entries: [hoursEntry(9001, 'pv1', 1.5), hoursEntry(9002, 'pv3', 1), hoursEntry(9003, 'pv4', 0.5),
            hoursEntry(9004, 'pv6', 1, 400)]
    });

    const page = document.createElement('projects-page');
    const detail = document.createElement('project-detail');
    appContext.append(page, detail);
    window.location.hash = '#projects';
    window.dispatchEvent(new Event('hashchange'));
    await wait(300);

    const undated = page.querySelector('[data-undated]');
    TestRunner.assert(!undated.hidden, 'undated group shown');
    TestRunner.assert(!undated.open, 'undated group collapsed by default');
    TestRunner.assertEquals(undated.querySelector('summary').textContent, 'No due date (1)');
    TestRunner.assert(undated.textContent.includes('pv misc'), 'undated project listed by display name');
    TestRunner.assert(!undated.textContent.includes('pv stale'), 'undated project with old last entry excluded');

    const cards = [...page.querySelectorAll('[data-months] .project-card')];
    TestRunner.assertEquals(cards.length, 1, 'only top-level dated project on the timeline (child nested)');
    const site = cards[0];
    TestRunner.assert(site.textContent.includes('pv site'), 'project name');
    TestRunner.assert(site.querySelector('.project-card__children').textContent.includes('pv sub'), 'child listed in card');
    TestRunner.assertEquals(site.querySelector('[data-progress]').textContent, '1/3 done');
    TestRunner.assertEquals(site.querySelector('[data-time]').textContent, '2.5h / 5.8h');
    TestRunner.assertEquals(site.querySelector('time').dateTime, dueIn(2), 'due = furthest incl. child');
    TestRunner.assert(!page.textContent.includes('pv future'), 'far future project paged out');
    TestRunner.assert(!site.querySelector('h4 a'), 'project name is plain text');
    TestRunner.assertEquals(site.querySelector('header a.task-item__details-link').getAttribute('href'), '#project/pv_site', 'chevron drill-down');
    TestRunner.assertEquals(site.querySelector('.project-card__children a.task-item__details-link').getAttribute('href'), '#project/pv_sub', 'sub-project chevron');
    TestRunner.assertEquals(page.querySelectorAll('.projects__timeline').length, 1, 'one continuous timeline container');
    TestRunner.assert(page.querySelector('.projects__timeline > .projects__month'), 'months inside timeline');

    const later = page.querySelector('[data-action="later"]');
    TestRunner.assert(!later.hidden, 'Later button shown');
    later.click();
    await wait(300);
    TestRunner.assert(page.textContent.includes('pv future'), 'next page shows far future (archived) project');
    TestRunner.assert(page.querySelector('[data-undated]').hidden, 'no undated activity in later window');
    page.querySelector('[data-action="earlier"]').click();
    await wait(300);

    appContext.tasks.value = [{ exid: 'pv2', description: 'Build', project: 'pv_site' }];
    window.location.hash = '#project/pv_site';
    window.dispatchEvent(new Event('hashchange'));
    await wait(300);
    TestRunner.assert(!detail.querySelector('[data-found]').hidden, 'detail found');
    TestRunner.assertEquals(detail.querySelector('[data-name]').textContent, 'pv site');
    TestRunner.assertEquals(detail.querySelector('[data-stat="progress"]').textContent, '1/3 done (33%)');
    const taskItems = [...detail.querySelectorAll('.project-detail__tasks li')];
    TestRunner.assertEquals(taskItems.length, 2, 'member tasks listed (child project dedicated task excluded)');
    TestRunner.assert(taskItems.some(li => li.classList.contains('project-detail__task--done')), 'completed task styled');
    TestRunner.assert(detail.querySelector('.project-detail__tasks a[href="#task/pv2"]'), "today's task links to editor");
    TestRunner.assert(detail.querySelector('[data-children]').textContent.includes('pv sub'), 'sub-project shown');

    window.location.hash = '#project/nope';
    window.dispatchEvent(new Event('hashchange'));
    await wait(300);
    TestRunner.assert(!detail.querySelector('[data-missing]').hidden, 'unknown project shows not found');

    page.remove();
    detail.remove();
    appContext.tasks.value = [];
    window.location.hash = '';
});

// ── Project-tasks & new project form ────────────────────────────────────────

TestRunner.test('projects: project-task (project:<tag>) defines an empty project', async () => {
    const projects = buildProjects([
        { exid: 't1', project: 'sp_parent' },
        { exid: 'sp_empty', description: 'Empty', metadata: { project: 'sp_empty' } },
        { exid: 'sp_child', description: 'Child', projects: ['sp_parent', 'sp_child'], due: '2026-03-01', metadata: { project: 'sp_child' } },
        { exid: 'sp_parent_lookalike' }
    ]);
    const empty = findProject(projects, 'sp_empty');
    TestRunner.assert(empty, 'project-task with no members is a project');
    TestRunner.assertEquals(empty.count, 0);
    const child = findProject(projects, 'sp_child');
    TestRunner.assertEquals(child.parent, 'sp_parent', 'first other tag nests project');
    TestRunner.assertEquals(child.count, 0, 'self-tagged project-task is not its own member');
    TestRunner.assertEquals(child.due, '2026-03-01');
    TestRunner.assert(!projects.some(p => p.tag === 'sp_child'), 'child not top-level');
    TestRunner.assertEquals(projectOptions(projects).join(','), 'sp_parent,sp_child,sp_empty', 'only project tags suggested');
});

TestRunner.test('projects page: new project form always creates/marks the project-task', async () => {
    await seed({ tasks: [{ exid: 'np_existing', description: 'Already here', projects: [], lastModified: new Date(2020, 0, 1) }] });
    appContext.tasks.value = [];
    const page = document.createElement('projects-page');
    appContext.append(page);
    window.location.hash = '#projects';
    window.dispatchEvent(new Event('hashchange'));
    await wait(300);

    const form = page.querySelector('[data-new-project]');
    const submit = (values) => {
        for (const name of ['name', 'due', 'parent', 'description', 'estimate']) form.elements[name].value = values[name] || '';
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    };

    submit({ name: 'np alpha' });
    await wait(300);
    const db = await TimesheetDB();
    const alpha = (await db.getAllTasks()).find(t => t.exid === 'np_alpha');
    TestRunner.assert(alpha, 'project-task created without description');
    TestRunner.assertEquals(alpha.description, 'np alpha', 'description defaults to the name');
    TestRunner.assertEquals(alpha.metadata?.project, 'np_alpha', 'marked project:np_alpha');
    TestRunner.assert(page.textContent.includes('np alpha'), 'empty project shown on page');
    TestRunner.assertEquals(form.elements.name.value, '', 'form reset');
    TestRunner.assert([...page.querySelectorAll('[data-new-project] datalist option')].some(o => o.value === 'np_alpha'), 'parent datalist lists project');
    TestRunner.assert(appContext.projectTags.value.includes('np_alpha'), 'projectTags includes new project');

    submit({ name: 'np beta', due: dueIn(1), parent: 'np_alpha', description: 'Beta work', estimate: '3h' });
    await wait(400);
    const beta = (await db.getAllTasks()).find(t => t.exid === 'np_beta');
    TestRunner.assertEquals(beta.description, 'Beta work');
    TestRunner.assertEquals(beta.projects.join(' '), 'np_alpha', 'task tagged with parent');
    TestRunner.assertEquals(beta.due, dueIn(1));
    TestRunner.assertEquals(beta.estimate, '3h');
    TestRunner.assertEquals(beta.metadata?.project, 'np_beta');
    TestRunner.assertEquals(findProject(appContext.projects.value, 'np_beta')?.parent, 'np_alpha', 'nested under parent');

    submit({ name: 'np_existing' });
    await wait(300);
    const existing = (await db.getAllTasks()).filter(t => t.exid === 'np_existing');
    TestRunner.assertEquals(existing.length, 1, 'no duplicate task');
    TestRunner.assertEquals(existing[0].description, 'Already here', 'description kept when none given');
    TestRunner.assertEquals(existing[0].metadata?.project, 'np_existing', 'existing task marked as project-task');
    TestRunner.assert(!appContext.tasks.value.some(t => t.exid === 'np_existing'), 'existing task not pulled onto today');
    TestRunner.assertEquals(findProject(appContext.projects.value, 'np_existing')?.task?.exid, 'np_existing', 'existing task is the project task');

    page.remove();
    appContext.tasks.value = [];
    window.location.hash = '';
});

TestRunner.test('projects: a task whose exid matches a +tag stays a plain task unless marked', async () => {
    await seed({ tasks: [
        { exid: 'tx_a', description: 'Task A', projects: [] },
        { exid: 'tx_b', description: 'Task B', projects: ['tx_a'] }
    ] });
    appContext.dispatchEvent(new CustomEvent('updateState', { detail: { type: 'loadProjects' } }));
    await wait(300);
    const project = findProject(appContext.projects.value, 'tx_a');
    TestRunner.assert(project, 'tx_a tag is a project');
    TestRunner.assertEquals(project.task, null, 'unmarked task A is not its project-task');
    TestRunner.assertEquals(project.tasks.map(t => t.exid).join(','), 'tx_b', 'task B is a member');
});

TestRunner.test('projects: project:<tag> round-trips through todo.txt', async () => {
    const task = lineToTask('#T42 Website +client due:2027-01-01 project:webapp-2026');
    TestRunner.assertEquals(task.metadata?.project, 'webapp-2026', 'owned tag parsed into metadata');
    TestRunner.assertEquals(task.description, 'Website');
    TestRunner.assert(taskToLine(task).includes('project:webapp-2026'), 'owned tag written back');
});

TestRunner.test('projects: project-task off today can be edited from its project page', async () => {
    await import('../tasks/task-detail.js');
    await seed({ tasks: [
        { exid: 'ed_proj', description: 'Old name', projects: [], lastModified: new Date(2020, 0, 1), metadata: { project: 'ed_proj' } },
        { exid: 'ed_t1', description: 'Member', projects: ['ed_proj'], lastModified: new Date(2020, 0, 1) }
    ] });
    appContext.tasks.value = [];
    await appContext.refreshTaskLists();
    const detail = document.createElement('project-detail');
    appContext.append(detail);
    window.location.hash = '#project/ed_proj';
    window.dispatchEvent(new Event('hashchange'));
    await wait(300);
    const link = detail.querySelector('[data-dedicated] a');
    TestRunner.assert(!detail.querySelector('[data-dedicated]').hidden, 'edit project task link shown');
    TestRunner.assertEquals(link.getAttribute('href'), '#task/ed_proj');
    detail.remove();

    const taskDetail = document.createElement('task-detail');
    appContext.append(taskDetail);
    window.location.hash = '#task/ed_proj';
    window.dispatchEvent(new Event('hashchange'));
    await wait();
    const form = taskDetail.querySelector('form');
    TestRunner.assert(!form.hidden, 'off-today project-task found');
    form.elements.description.value = 'New name';
    form.elements.due.value = '2027-05-01';
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await wait(300);
    const saved = (await (await TimesheetDB()).getAllTasks()).find(t => t.exid === 'ed_proj');
    TestRunner.assertEquals(saved.description, 'New name', 'saved to DB');
    TestRunner.assertEquals(saved.due, '2027-05-01');
    TestRunner.assertEquals(saved.metadata?.project, 'ed_proj', 'owned tag kept');
    TestRunner.assert(!appContext.tasks.value.some(t => t.exid === 'ed_proj'), 'not pulled onto today');
    taskDetail.remove();
    window.location.hash = '';
});

TestRunner.test('projects: project-task exid can differ from the tag it owns', async () => {
    const projects = buildProjects([
        { exid: 'T42', description: 'some webapp project', projects: ['client'], due: '2027-02-01', metadata: { project: 'webapp-2026' } },
        { exid: 'T43', description: 'some task', projects: ['webapp-2026'] },
        { exid: 'webapp-2026', description: 'Plain task named like the tag', projects: [] }
    ], { T42: 1, T43: 2 });
    const project = findProject(projects, 'webapp-2026');
    TestRunner.assertEquals(project.task?.exid, 'T42', 'owner found by project: key');
    TestRunner.assertEquals(project.due, '2027-02-01');
    TestRunner.assertEquals(project.parent, 'client');
    TestRunner.assertEquals(project.tasks.map(t => t.exid).join(), 'T43', 'members via +tag');
    TestRunner.assertEquals(project.uncategorized, 1, 'owner time is uncategorized');
    TestRunner.assertEquals(project.hours, 3);
});

TestRunner.test('projects: duplicate project: claims — first wins, others stay plain', async () => {
    const owners = projectOwners([
        { exid: 'later', creationDate: new Date(2026, 5, 2), metadata: { project: 'dup' } },
        { exid: 'early', creationDate: new Date(2026, 5, 1), metadata: { project: 'dup' } },
        { exid: 'x', creationDate: new Date(2026, 1, 1), metadata: { project: 'own' } },
        { exid: 'own', creationDate: new Date(2026, 5, 1), metadata: { project: 'own' } }
    ]);
    TestRunner.assertEquals(owners.dup.exid, 'early', 'oldest claim wins');
    TestRunner.assertEquals(owners.own.exid, 'own', 'exid equal to the tag wins');
    const [project] = buildProjects([
        { exid: 'early', creationDate: new Date(2026, 5, 1), metadata: { project: 'dup' } },
        { exid: 'later', creationDate: new Date(2026, 5, 2), projects: ['dup'], metadata: { project: 'dup' } }
    ]);
    TestRunner.assertEquals(project.task.exid, 'early');
    TestRunner.assertEquals(project.tasks.map(t => t.exid).join(), 'later', 'losing claimant is an ordinary member');
});
