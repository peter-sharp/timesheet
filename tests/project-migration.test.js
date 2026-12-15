// DB v11 migration: stored projects and implicit project-tasks become explicit project-tasks (`project:<tag>`),
// legacy `project` strings become `projects` arrays, and the old `projects` store is removed.
import { migrateProjectsToTasks } from '../timesheetDb.js';

const DB = 'migration-test-v11';
const req = (r) => new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });

// Opens the scratch DB at `version`, running `onUpgrade(db, tx)` inside the versionchange transaction
function open(version, onUpgrade) {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(DB, version);
        let pending = Promise.resolve();
        request.onupgradeneeded = (ev) => { pending = onUpgrade(ev.target.result, ev.target.transaction) || Promise.resolve(); };
        request.onsuccess = async () => { await pending; resolve(request.result); };
        request.onerror = () => reject(request.error);
    });
}

TestRunner.test('migration v11: stored + implicit projects become project:<tag> tasks', async () => {
    await req(indexedDB.deleteDatabase(DB));
    // v10 layout: tasks (auto-increment, legacy `project` index) + projects store
    const v10 = await open(10, (db) => {
        const tasks = db.createObjectStore('tasks', { autoIncrement: true });
        tasks.createIndex('exid', 'exid', { unique: true });
        tasks.createIndex('project', 'project', { unique: false });
        tasks.add({ exid: 'site', description: 'Website', project: 'client' }); // implicit project-task
        tasks.add({ exid: 'w1', description: 'Page', project: 'site' }); // legacy single project
        tasks.add({ exid: 'w2', description: 'Multi', projects: ['site', 'other'] });
        tasks.add({ exid: 'plain', description: 'Nothing to do' });
        tasks.add({ exid: 'empty_proj', description: 'Has task already' });
        const projects = db.createObjectStore('projects', { keyPath: 'tag' });
        projects.add({ tag: 'stored_only', due: '2027-02-01', parent: 'site', created: new Date(2026, 0, 2) });
        projects.add({ tag: 'empty_proj', due: '2027-03-01', parent: '', created: new Date(2026, 0, 3) });
    });
    v10.close();

    const v11 = await open(11, (db, tx) => {
        const tasks = tx.objectStore('tasks');
        tasks.deleteIndex('project');
        tasks.createIndex('projects', 'projects', { unique: false, multiEntry: true });
        return migrateProjectsToTasks(db, tx);
    });
    const all = await req(v11.transaction('tasks').objectStore('tasks').getAll());
    const byExid = Object.fromEntries(all.map(t => [t.exid, t]));

    TestRunner.assert(!v11.objectStoreNames.contains('projects'), 'projects store removed');
    TestRunner.assertEquals(byExid.site.metadata?.project, 'site', 'implicit project-task marked');
    TestRunner.assertEquals(JSON.stringify(byExid.site.projects), '["client"]', 'legacy project converted');
    TestRunner.assert(!('project' in byExid.w1), 'legacy field removed');
    TestRunner.assertEquals(JSON.stringify(byExid.w1.projects), '["site"]');
    TestRunner.assertEquals(byExid.w1.metadata, undefined, 'member not marked');
    TestRunner.assertEquals(byExid.plain.metadata, undefined, 'unrelated task untouched');
    TestRunner.assertEquals(byExid.empty_proj.metadata?.project, 'empty_proj', 'existing task for stored project marked');
    TestRunner.assertEquals(byExid.empty_proj.due, '2027-03-01', 'stored due fills blank due');
    TestRunner.assertEquals(byExid.empty_proj.description, 'Has task already', 'description kept');
    const created = byExid.stored_only;
    TestRunner.assert(created, 'task created for stored-only project');
    TestRunner.assertEquals(created.metadata?.project, 'stored_only');
    TestRunner.assertEquals(created.description, 'stored only');
    TestRunner.assertEquals(JSON.stringify(created.projects), '["site"]', 'stored parent becomes tag');
    TestRunner.assertEquals(created.due, '2027-02-01');
    const multi = await req(v11.transaction('tasks').objectStore('tasks').index('projects').getAll('other'));
    TestRunner.assertEquals(multi.map(t => t.exid).join(), 'w2', 'multiEntry projects index works');
    v11.close();
    await req(indexedDB.deleteDatabase(DB));
});
