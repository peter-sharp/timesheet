import {ContextProvider} from './utils/Context.js';
import signal, { effect } from './utils/Signal.js';
import store from './timesheetStore.js';
import TimesheetDB from './timesheetDb.js';
import calcDuration from './utils/calcDuration.js';
import reduce from './utils/reduce.js';
import reduceDuration from './utils/reduceDuration.js';
import extract from './utils/extract.js';
import first from './utils/first.js';
import last from './utils/last.js';
import { getLinkedFiles, verifyPermission } from './fileSync.js';
import { readLinkedFiles, linkedFilesChanged, parseFiles, parseBase, filesChangedExternally, assignMissingExids, planInbound, renderFiles, writeLinkedFiles } from './syncEngine.js';

const FILE_POLL_MS = 5000;
// Unfinished tasks carry over while they have time logged within this many previous days with entries
const CARRY_OVER_DAYS = 3;
import { isEstimateMet } from './utils/estimate.js';
import { dateKey, isIsoDate, scheduledDate, isFutureScheduled, isScheduledDue, withSchedule, scheduleOn, startedToday } from './utils/schedule.js';
import { buildProjects, taskProjects, extractProjects, parseProjectInput, isProjectTask, markProjectTask, projectName, projectOwners, projectTaskTag } from './utils/projects.js';

// Pure function: calculate gaps between entries
const calculateGaps = (entries) => entries.map((entry, i, arr) => {
    const prevEntry = arr[i - 1];
    const gap = prevEntry ? calcDuration({ start: prevEntry.end, end: entry.start }) : undefined;
    return { ...entry, gap };
});

// Pure function: sort entries by start time
const sortByStart = (entries) => [...entries].sort((a, b) => {
    const startA = new Date(a.start).getTime();
    const startB = new Date(b.start).getTime();
    return startA - startB;
});

// Pure function: find most recent entry by end time
const findMostRecentEntryByEndTime = (entries) => {
    if (!entries || entries.length === 0) return null;
    return entries.reduce((mostRecent, current) => {
        if (!mostRecent || !mostRecent.end) return current;
        if (!current.end) return mostRecent;
        return current.end > mostRecent.end ? current : mostRecent;
    }, null);
};

// Pure function: calculate task totals from entries
const calculateTaskTotals = (entries) => {
    const taskTotals = {};
    for (const entry of entries) {
        taskTotals[entry.task] = taskTotals[entry.task] || {
            task: entry.task,
            total: 0,
            mostRecentEntry: new Date(0, 0, 0),
            synced: true
        };
        taskTotals[entry.task].total += calcDuration(entry);
        if (!entry.synced) taskTotals[entry.task].synced = false;
        if (entry.start > taskTotals[entry.task].mostRecentEntry) {
            taskTotals[entry.task].mostRecentEntry = entry.start;
        }
    }
    return taskTotals;
};

// Pure function: merge tasks with totals
const mergeTasksWithTotals = (tasks, taskTotals) => {
    const oldTasks = tasks.map(x => typeof x === "string" ? { exid: x, description: x } : x);
    let mergedTasks = [];

    if (oldTasks.length >= Object.keys(taskTotals).length) {
        for (const task of oldTasks) {
            mergedTasks.push({ ...task, ...(taskTotals[task.exid] || { total: 0 }) });
        }
    } else {
        const tasksByExid = oldTasks.reduce((xs, x) => ({ ...xs, [x.exid]: x }), {});
        for (const [exid, stats] of Object.entries(taskTotals)) {
            mergedTasks.push({ ...(tasksByExid[exid] || {}), ...stats, exid });
        }
    }

    // Deduplicate by exid
    const tasksByExid = mergedTasks.reduce((xs, x) => ({ ...xs, [x.exid]: { ...(xs[x.exid] || {}), ...x } }), {});
    return Object.values(tasksByExid);
};

// Pure function: returns true if the given Date falls on a configured workday
const isWorkday = (date, workdays) => workdays.includes(date.getDay());

// Pure function: calculate duration totals
const calculateDurationTotals = (entries) => {
    const durationTotal = reduce(reduceDuration, 0, entries);
    const { start } = first(entries) || {};
    const { end } = last(entries) || {};
    const durationTotalNoGaps = calcDuration({ start, end });
    const durationTotalGaps = durationTotalNoGaps - durationTotal;
    return { durationTotal, durationTotalGaps };
};

customElements.define('app-context', class extends HTMLElement {
    settings = signal({})
    newEntry = signal({})
    entries = signal([])
    tasks = signal([])
    timeSnapThreshold = signal(6)
    clients = signal([])
    durationTotal = signal(0)
    durationTotalGaps = signal(0)
    currentTask = signal({})
    stats = signal({})
    deleted = signal([])
    deletedTasks = signal([])
    allTasks = signal([])
    todaysTasks = signal([])
    allTasksWithDeleted = signal([])
    historicalDays = signal([])
    noMoreEntries = signal(false)
    // Open tasks scheduled (t:YYYY-MM-DD) after today, soonest first; kept off today's list
    upcomingTasks = signal([])
    weeklyStats = signal(null)
    monthlyStats = signal(null)
    monthlyTrend = signal([])
    filterQuery = signal('')
    // Add form "More info" values narrowing the search: { exid, project, client, estimate, scheduled, due }
    filterFields = signal({})
    archivedSearchResults = signal([])
    // Hours per task from entries NOT in the in-memory `entries` (i.e. previous days),
    // used with today's totals to compare all-time task time against its estimate
    taskPastTotals = signal({})
    // Derived project summaries (see utils/projects.js) and the projects timeline page offset
    projects = signal([])
    projectsOffset = signal(0)
    // Every known project tag: task +tags plus tags owned by project-tasks (`project:<tag>`)
    projectTags = signal([])
    // Exids of the tasks owning a project tag (first claim wins; duplicates stay plain tasks)
    projectTaskExids = signal([])
    // Completed entries logged on the project-task shown on the project page (uncategorized time)
    projectEntries = signal([])
    // Validation message from the last project edit ('' when it succeeded)
    projectError = signal('')
    // Open, non-project tasks a project page can link: tasks with no project first
    linkableTasks = signal([])
    // Outcome of the last todo.txt/done.txt sync, shown so users see why the lists did or didn't change:
    // { state: 'unlinked'|'syncing'|'ok'|'needs-access'|'error', at, added, updated, removed, needsAccess, warnings, error }
    fileSyncStatus = signal({ state: 'unlinked', warnings: [] })

    stateProvider = new ContextProvider(this, 'state', {
        settings: this.settings,
        newEntry: this.newEntry,
        entries: this.entries,
        tasks: this.tasks,
        timeSnapThreshold: this.timeSnapThreshold,
        clients: this.clients,
        durationTotal: this.durationTotal,
        durationTotalGaps: this.durationTotalGaps,
        currentTask: this.currentTask,
        stats: this.stats,
        allTasks: this.allTasks,
        todaysTasks: this.todaysTasks,
        allTasksWithDeleted: this.allTasksWithDeleted,
        historicalDays: this.historicalDays,
        noMoreEntries: this.noMoreEntries,
        upcomingTasks: this.upcomingTasks,
        weeklyStats: this.weeklyStats,
        monthlyStats: this.monthlyStats,
        monthlyTrend: this.monthlyTrend,
        filterQuery: this.filterQuery,
        filterFields: this.filterFields,
        archivedSearchResults: this.archivedSearchResults,
        taskPastTotals: this.taskPastTotals,
        projects: this.projects,
        projectsOffset: this.projectsOffset,
        projectTags: this.projectTags,
        projectTaskExids: this.projectTaskExids,
        projectEntries: this.projectEntries,
        projectError: this.projectError,
        linkableTasks: this.linkableTasks,
        fileSyncStatus: this.fileSyncStatus
    });

    connectedCallback() {
        this.style.display = 'contents';

        // Listen for state update events from child components
        this._handleStateEvent = this.handleStateEvent.bind(this);
        this.addEventListener('updateState', this._handleStateEvent);

        // Start midnight rollover check
        this._currentDate = new Date().toDateString();
        this._scheduleRolloverCheck();

        // Sync inbound from linked files when tab regains focus
        this._handleVisibilityChange = () => {
            if (document.visibilityState === 'visible') {
                // Check for date rollover immediately when tab becomes visible.
                // requestIdleCallback won't fire while the computer is sleeping, so
                // stale state from yesterday can persist until the user returns to the tab.
                const now = new Date().toDateString();
                if (now !== this._currentDate) {
                    this._currentDate = now;
                    this._reloadTodayData();
                    return; // _reloadTodayData handles sync as well
                }

                this.scheduleFileSync();
            }
        };
        document.addEventListener('visibilitychange', this._handleVisibilityChange);

        // Other open tabs/windows of the app: reload when one of them saves, so this tab's
        // stale in-memory tasks never get written back over newer data (or todo.txt edits)
        if (typeof BroadcastChannel === 'function') {
            this._channel = new BroadcastChannel('timesheet-state');
            this._channel.onmessage = () => this._reloadFromStore().catch(e => console.warn('Reload from other tab failed:', e));
        }

        // Editing todo.txt in a side-by-side editor doesn't change visibility, so
        // also sync on window focus and poll file timestamps while visible
        this._handleFocus = () => this.scheduleFileSync();
        window.addEventListener('focus', this._handleFocus);
        this._filePoll = setInterval(async () => {
            if (document.visibilityState !== 'visible') return;
            try {
                if (await linkedFilesChanged()) this.scheduleFileSync();
            } catch (e) {
                console.warn('File sync poll failed:', e);
            }
        }, FILE_POLL_MS);
    }

    disconnectedCallback() {
        this.removeEventListener('updateState', this._handleStateEvent);
        document.removeEventListener('visibilitychange', this._handleVisibilityChange);
        window.removeEventListener('focus', this._handleFocus);
        clearInterval(this._filePoll);
        this._channel?.close();
    }

    // Check if the date has rolled over (app left open past midnight)
    _scheduleRolloverCheck() {
        requestIdleCallback(() => {
            if (!this.isConnected) return;
            const now = new Date().toDateString();
            if (now !== this._currentDate) {
                this._currentDate = now;
                this._reloadTodayData();
            }
            // Re-schedule (checks roughly every idle period)
            this._scheduleRolloverCheck();
        }, { timeout: 60000 });
    }

    async _reloadTodayData() {
        const freshState = await store.read();
        this.entries.value = [...freshState.entries];
        this.tasks.value = [...freshState.tasks];
        // Reset historical browse state on day rollover
        this.historicalDays.value = [];
        this.noMoreEntries.value = false;
        await this._ensureEntryTasksLoaded();
        await this._carryOverPreviousDayTasks();
        await this._addScheduledTasksToToday();
        this.recalculateTaskTotals();
        this.recalculateTotals();
        await this.refreshTaskLists();
        // Day rolled over: yesterday's hours are now past hours
        await this.refreshTaskPastTotals(this.tasks.value.map(t => t.exid));
        this.scheduleFileSync();
    }

    // Replace in-memory state with what's stored (another tab saved newer data)
    async _reloadFromStore() {
        const fresh = await store.read();
        this.entries.value = [...fresh.entries];
        this.tasks.value = [...fresh.tasks];
        this.clients.value = [...(fresh.clients || [])];
        this.currentTask.value = fresh.currentTask || {};
        this.deleted.value = fresh.deleted || [];
        this.deletedTasks.value = fresh.deletedTasks || [];
        await this._ensureEntryTasksLoaded();
        this.recalculateTaskTotals();
        this.recalculateTotals();
        await this.refreshTaskLists();
        if (this._projectsLoaded) await this.handleLoadProjects();
    }

    // Loads previous-days hours for the given task(s) into taskPastTotals. Entries already held
    // in memory (today's) are excluded so they aren't double counted with task.total.
    async refreshTaskPastTotals(exids) {
        const ids = [...new Set([].concat(exids).filter(Boolean))];
        if (!ids.length) return;
        const db = await TimesheetDB();
        const todaysIds = new Set(this.entries.value.map(e => e.id));
        const pastHours = (await db.getEntriesByTasks(ids))
            .filter(e => !todaysIds.has(e.id) && e.start && e.end)
            .reduce((totals, e) => ({
                ...totals,
                [e.task]: (totals[e.task] || 0) + calcDuration({ start: new Date(e.start), end: new Date(e.end) })
            }), Object.fromEntries(ids.map(id => [id, 0])));
        this.taskPastTotals.value = { ...this.taskPastTotals.value, ...pastHours };
    }

    // Loads full task data for tasks referenced by today's entries but missing from
    // today's task list (e.g. the task's lastModified is from a previous day but the
    // user worked on it again today). Updates lastModified to today in the DB so the
    // task appears correctly on subsequent reloads.
    async _ensureEntryTasksLoaded() {
        const entryExids = [...new Set(this.entries.value.map(e => e.task))];
        const missingExids = entryExids.filter(exid => !this.tasks.value.find(t => t.exid === exid));
        if (missingExids.length === 0) return;

        const db = await TimesheetDB();
        const allTasks = await db.getAllTasks();
        const today = new Date();
        const loadedTasks = [];

        for (const exid of missingExids) {
            const task = allTasks.find(t => t.exid === exid);
            if (task) {
                // Touch lastModified so this task is included in getTasksModifiedToday() on next load.
                // Worked on today, so a later scheduled start moves to today.
                const loaded = { ...startedToday(task), lastModified: today };
                await db.updateTask(loaded, { preserveTimestamp: false });
                loadedTasks.push(loaded);
            }
        }

        if (loadedTasks.length > 0) {
            this.tasks.value = [...this.tasks.value, ...loadedTasks];
        }
    }

    // Carries unfinished tasks with entries in the last CARRY_OVER_DAYS days with entries
    // (skips weekends/gaps) into today's list. Touches lastModified so they stay on reload.
    async _carryOverPreviousDayTasks() {
        const db = await TimesheetDB();
        const today = new Date();
        const todayStart = new Date(today);
        todayStart.setHours(0, 0, 0, 0);

        let oldest = null;
        for (let i = 0, day = todayStart; i < CARRY_OVER_DAYS; i++) {
            day = await db.getPreviousDayWithEntries(day);
            if (!day) break;
            oldest = day;
        }
        if (!oldest) return;

        const listed = new Set(this.tasks.value.map(t => String(t.exid)));
        const recentEntries = await db.getEntriesByDateRange(oldest, new Date(todayStart.getTime() - 1));
        const exids = [...new Set(recentEntries.map(e => e.task))]
            .filter(exid => exid && !listed.has(String(exid)));
        await this._addOpenTasksToToday(db, exids);
    }

    // Open tasks whose scheduled start (t:) has arrived join today's list and carry over until complete
    async _addScheduledTasksToToday() {
        const db = await TimesheetDB();
        const listed = new Set(this.tasks.value.map(t => String(t.exid)));
        const today = dateKey();
        const exids = (await db.getScheduledTasks())
            .filter(t => isScheduledDue(t, today) && !listed.has(String(t.exid)))
            .map(t => t.exid);
        return this._addOpenTasksToToday(db, exids);
    }

    // Tasks scheduled after today leave today's list: saved to the DB and shown under Upcoming instead.
    // A task being timed stays put.
    async _moveFutureTasksOff() {
        const today = dateKey();
        const timing = this.newEntry.value?.start ? String(this.newEntry.value.task) : null;
        const future = this.tasks.value.filter(t => isFutureScheduled(t, today) && String(t.exid) !== timing);
        if (!future.length) return;
        const db = await TimesheetDB();
        for (const task of future) await db.updateTask(task);
        const moved = new Set(future.map(t => String(t.exid)));
        this.tasks.value = this.tasks.value.filter(t => !moved.has(String(t.exid)));
        this.todaysTasks.value = this.todaysTasks.value.filter(t => !moved.has(String(t.exid)));
        this.upcomingTasks.value = await this._loadUpcomingTasks(db);
    }

    async _loadUpcomingTasks(db) {
        const today = dateKey();
        return (await db.getScheduledTasks())
            .filter(t => isFutureScheduled(t, today))
            .sort((a, b) => scheduledDate(a).localeCompare(scheduledDate(b)));
    }

    // Lists the given tasks today if they're still open. Touches lastModified so they stay on reload.
    async _addOpenTasksToToday(db, exids) {
        if (!exids.length) return [];
        const today = new Date();
        const added = (await db.getTasksByExids(exids))
            .filter(t => !t.complete && t.status !== 'complete' && !t.archived && !t.deleted)
            // Not before its scheduled start
            .filter(t => !isFutureScheduled(t))
            .map(t => ({ ...t, lastModified: today }));
        if (!added.length) return [];

        for (const task of added) await db.updateTask(task, { preserveTimestamp: false });
        this.tasks.value = [...this.tasks.value, ...added];
        return added;
    }

    // Remove blank or timestamp-only tasks from the database.
    // A task is considered blank if it has no exid, or has a numeric-only exid
    // (auto-generated from Date.now()) with no description.
    async _cleanupBlankTasks(db) {
        const allDbTasks = await db.getAllTasks();
        const isNumericTimestamp = (exid) => /^\d{10,}$/.test(String(exid));

        const blankTasks = allDbTasks.filter(t => {
            if (!t.exid) return true;
            if (isNumericTimestamp(t.exid) && !t.description) return true;
            return false;
        });

        if (blankTasks.length === 0) return;

        // Check which blank tasks have entries referencing them
        const allEntries = await db.getAllEntries();
        const entryTaskExids = new Set(allEntries.map(e => e.task));

        for (const task of blankTasks) {
            if (!task.exid) {
                // No exid at all - can't look up, skip (shouldn't normally happen with unique index)
                continue;
            }
            if (entryTaskExids.has(task.exid)) {
                // Has real time entries - give it a description instead of deleting
                await db.updateTask({ ...task, description: `Task ${task.exid}` });
            } else {
                // No entries reference it - safe to delete
                await db.permanentlyDeleteTask(task.exid);
            }
        }

        // Also clean up in-memory tasks array
        this.tasks.value = this.tasks.value.filter(t => {
            if (!t.exid) return false;
            if (isNumericTimestamp(t.exid) && !t.description) return false;
            return true;
        });

        console.log(`Cleaned up ${blankTasks.length} blank task(s) from database`);
    }

    // Refresh task lists from database (for datalist components)
    async refreshTaskLists() {
        const db = await TimesheetDB();
        this.allTasks.value = await db.getRecentTasks(500);
        this.todaysTasks.value = await db.getTodaysTasks();
        this.allTasksWithDeleted.value = await db.getAllTasksIncludingDeleted(500);
        this.upcomingTasks.value = await this._loadUpcomingTasks(db);
    }

    // Initialize state from storage
    async initialize(initialState) {
        const { settings, newEntry, entries, tasks, clients, currentTask, deleted, deletedTasks } = initialState;

        this.settings.value = { ...settings };
        this.newEntry.value = { ...newEntry };
        this.entries.value = [...entries];
        this.tasks.value = [...tasks];
        this.clients.value = [...clients];
        this.currentTask.value = currentTask || {};
        this.deleted.value = deleted || [];
        this.deletedTasks.value = deletedTasks || [];

        if (settings?.timeSnapThreshold !== undefined) {
            this.timeSnapThreshold.value = settings.timeSnapThreshold;
        }

        // Load full task data for any tasks referenced by today's entries but not in
        // today's task list (e.g. task lastModified is from a prior day)
        await this._ensureEntryTasksLoaded();

        // Bring unfinished tasks worked on the previous workday into today's list
        await this._carryOverPreviousDayTasks();

        // Tasks whose scheduled start has arrived (and stay until complete)
        await this._addScheduledTasksToToday();

        // Calculate initial totals
        this.recalculateTaskTotals();
        this.recalculateTotals();

        // Clean up blank/timestamp-only tasks from DB
        const db = await TimesheetDB();
        await this._cleanupBlankTasks(db);

        // Keep previous-days totals loaded for every listed task (for remaining estimates)
        this.tasks.effect(() => {
            const missing = this.tasks.value.map(t => t.exid).filter(exid => exid && !(exid in this.taskPastTotals.value));
            this.refreshTaskPastTotals(missing).catch(e => console.warn('Failed to load task past totals:', e));
        });

        // Load task lists for different datalist components
        this.allTasks.value = await db.getRecentTasks(500);
        this.todaysTasks.value = await db.getTodaysTasks();
        this.allTasksWithDeleted.value = await db.getAllTasksIncludingDeleted(500);
        this.upcomingTasks.value = await this._loadUpcomingTasks(db);

        // Project tags follow task changes
        this._unsubProjectTags?.();
        this._unsubProjectTags = effect(() => this.refreshProjectTags(), this.tasks, this.allTasksWithDeleted);

        // Initial file sync when app loads (idle)
        this.scheduleFileSync();
    }

    // Coalesce sync requests into one idle callback
    scheduleFileSync() {
        if (this._pendingFileSync) return;
        this._pendingFileSync = requestIdleCallback(() => {
            this._pendingFileSync = null;
            this.syncFiles();
        });
    }

    // Serialised two-way sync with linked todo.txt/done.txt. A request made
    // while a sync is running triggers exactly one more pass afterwards.
    syncFiles() {
        if (this._fileSync) {
            this._fileSyncAgain = true;
            return this._fileSync;
        }
        this._fileSync = (async () => {
            const summary = { added: 0, updated: 0, removed: 0, warnings: [], needsAccess: [], linked: false };
            let error = null;
            do {
                this._fileSyncAgain = false;
                try {
                    if (!await this._syncFilesOnce(summary)) this._fileSyncAgain = true;
                } catch (e) {
                    console.warn('File sync failed:', e);
                    error = e?.message || String(e);
                }
            } while (this._fileSyncAgain);
            this._setFileSyncStatus(summary, error);
        })().finally(() => { this._fileSync = null; });
        return this._fileSync;
    }

    _setFileSyncStatus({ added, updated, removed, warnings, needsAccess, linked }, error) {
        const state = error ? 'error'
            : needsAccess.length ? 'needs-access'
            : linked ? 'ok' : 'unlinked';
        this.fileSyncStatus.value = { state, at: new Date(), added, updated, removed, warnings, needsAccess, error };
    }

    // Returns false if a file changed mid-sync and another pass is needed.
    // Counts and warnings are accumulated into `summary` for the sync status line.
    async _syncFilesOnce(summary = { added: 0, updated: 0, removed: 0, warnings: [], needsAccess: [] }) {
        const files = await readLinkedFiles();
        summary.needsAccess = files.needsAccess || [];
        if (!files.todo && !files.done) return true;
        summary.linked = true;

        // Another tab synced since this one last did: its view of the tasks is stale, so
        // reload before rendering, otherwise old descriptions would overwrite the file
        const bases = { todo: files.todo?.base ?? null, done: files.done?.base ?? null };
        if (this._syncedBases && ['todo', 'done'].some(k => files[k] && bases[k] !== this._syncedBases[k])) {
            await this._reloadFromStore();
        }
        if (this.fileSyncStatus.value.state !== 'syncing') {
            this.fileSyncStatus.value = { ...this.fileSyncStatus.value, state: 'syncing' };
        }

        const db = await TimesheetDB();
        this._pendingExids ??= new Map();
        const fileTasks = assignMissingExids(parseFiles(files), Date.now(), this._pendingExids);

        if (filesChangedExternally(files)) {
            const plan = planInbound({
                baseTasks: parseBase(files),
                fileTasks,
                dbTasks: await db.getAllTasksIncludingDeleted(Infinity)
            });
            await this._applyInbound(db, plan);
            summary.added += plan.additions.length;
            summary.updated += plan.updates.length;
            summary.removed += plan.removals.length;
            summary.warnings = [...plan.warnings, ...this._projectClaimWarnings(fileTasks)];
        }
        await this._includeFileTasks(db, fileTasks);

        const content = renderFiles({
            fileTasks,
            // Upcoming tasks are off today's list but still belong in todo.txt
            viewTasks: [...this.tasks.value, ...this.upcomingTasks.value],
            dbTasks: await db.getAllTasksIncludingDeleted(Infinity),
            doneLinked: !!files.done
        });
        const written = await writeLinkedFiles(files, content);
        if (written) {
            // Exids are now in the files, so later passes read them back
            this._pendingExids.clear();
            this._syncedBases = { todo: files.todo ? content.todo : null, done: files.done ? content.done : null };
        }
        return written;
    }

    // File lines claiming a project tag (`project:<tag>`) that another task already owns
    _projectClaimWarnings(fileTasks) {
        const today = new Set(this.tasks.value.map(t => String(t?.exid)));
        const known = [...this.tasks.value, ...this.allTasksWithDeleted.value.filter(t => t && !t.deleted && !today.has(String(t.exid)))];
        const owners = projectOwners(known);
        return fileTasks.filter(isProjectTask)
            .filter(t => owners[projectTaskTag(t)] && String(owners[projectTaskTag(t)].exid) !== String(t.exid))
            .map(t => ({
                description: t.description || `#${t.exid}`,
                reason: `project:${projectTaskTag(t)} is already owned by "${owners[projectTaskTag(t)].description}"; treated as a normal task`
            }));
    }

    // Open tasks in todo.txt are always on today's list, however long since they were worked on
    async _includeFileTasks(db, fileTasks) {
        const listed = new Set(this.tasks.value.map(t => String(t.exid)));
        const exids = fileTasks.filter(t => !t.complete && !listed.has(String(t.exid))).map(t => t.exid);
        if (!(await this._addOpenTasksToToday(db, exids)).length) return;
        this.recalculateTaskTotals();
        await this.refreshTaskLists();
    }

    // Apply external file edits. Tasks outside today's view are updated in the DB
    // with their timestamp preserved so they don't bypass the daily rollover.
    async _applyInbound(db, { updates, additions, removals }) {
        if (!updates.length && !additions.length && !removals.length) return;

        const viewExids = new Set(this.tasks.value.map(t => String(t.exid)));
        const viewChanges = new Map();
        for (const { exid, changes } of updates) {
            if (viewExids.has(String(exid))) {
                viewChanges.set(String(exid), changes);
                continue;
            }
            const [current] = await db.getTasksByExids([exid]);
            if (current) await db.updateTask({ ...current, ...changes }, { preserveTimestamp: true });
        }

        const withStatus = (task, changes) => {
            if (changes.complete === undefined || changes.complete === !!task.complete) return { ...task, ...changes };
            return { ...task, ...changes, status: changes.complete ? 'complete' : 'not-started' };
        };
        const now = Date.now();
        this.tasks.value = [
            ...this.tasks.value.map(t => {
                const changes = viewChanges.get(String(t.exid));
                return changes ? { ...withStatus(t, changes), lastModified: new Date() } : t;
            }),
            // creationDate marks when the line entered the app (projects use it for their default due date)
            ...additions.map((t, i) => ({ ...t, creationDate: t.creationDate || new Date(), id: now + i, deleted: false, lastModified: new Date() }))
        ];

        for (const exid of removals) await this.handleArchiveTask({ exid });

        // Lines scheduled after today (t:) leave today's list
        await this._moveFutureTasksOff();
        this.recalculateTaskTotals();
        await this.persistState({ fileSync: false });
        await this.refreshTaskLists();
        // Projects are derived on demand; refresh them once a page has asked for them
        if (this._projectsLoaded) await this.handleLoadProjects();
    }

    // Handlers that await the DB before changing state (e.g. ensureTask) must be saved once they
    // finish: persisting straight after the call would save the old state, losing the change on reload
    persistAfter(pending) {
        return pending
            .then(() => this.persistState())
            .catch(e => console.error('State update failed:', e));
    }

    // Main event handler - processes all state change events
    handleStateEvent(ev) {
        const { type, ...data } = ev.detail;
        console.log('State event:', type, data);

        switch (type) {
            case 'newEntry':
                this.handleNewEntry(data);
                break;
            case 'clearNewEntry':
                this.handleClearNewEntry();
                break;
            case 'changedEntry':
                this.persistAfter(this.handleChangedEntry(data));
                return;
            case 'deleteEntry':
                this.handleDeleteEntry(data);
                break;
            case 'fillGap':
                this.persistAfter(this.handleFillGap(data));
                return;
            case 'startTask':
                // Tasks off today's list (e.g. a project-task started from its project page) join it first
                if (!this.tasks.value.some(t => String(t.exid) === String(data.exid))) {
                    this.ensureTask(String(data.exid)).then(() => {
                        this.handleStartTask(data);
                        this.persistState();
                    });
                    return;
                }
                this.handleStartTask(data);
                break;
            case 'stopTask':
                this.handleStopTask(data);
                break;
            case 'addTask':
                this.persistAfter(this.handleAddTask(data));
                return;
            case 'addTasks':
                this.handleAddTasks(data);
                break;
            case 'archiveTask':
                this.handleArchiveTask(data);
                break;
            case 'deleteTask':
                this.handleDeleteTask(data);
                break;
            case 'taskPriorityChanged':
                this.handleTaskPriorityChanged(data);
                break;
            case 'updateTask':
                this.handleUpdateTask(data);
                break; // tasks off today's list are written to the DB by the handler
            case 'taskComplete':
                this.handleTaskComplete(data);
                break;
            case 'taskStatusChanged':
                // Tasks off today's list (e.g. archived project members) are written straight to the DB
                if (!this.tasks.value.some(t => String(t.exid) === String(data.exid))) {
                    this.handleOffTodayStatusChanged(data);
                    return;
                }
                this.handleTaskStatusChanged(data);
                break;
            case 'taskSyncChanged':
                this.handleTaskSyncChanged(data);
                break;
            case 'updateSettings':
                this.handleUpdateSettings(data);
                break;
            case 'import':
                this.handleImport(data);
                break;
            case 'grantFileAccess':
                this.handleGrantFileAccess();
                return; // sync persists its own changes
            case 'syncFiles':
                this.syncFiles();
                return; // sync persists its own changes
            case 'filterTasks':
                this.handleFilterTasks(data);
                return; // skip persistState — transient UI state
            case 'addArchivedToToday':
                this.handleAddArchivedToToday(data);
                break;
            case 'loadPreviousDay':
                this.handleLoadPreviousDay();
                return; // skip persistState — historical data is read-only browse
            case 'loadStats':
                this.handleLoadStats(data);
                return; // skip persistState — stats are derived read-only data
            case 'loadProjects':
                this._projectsLoaded = true;
                this.handleLoadProjects(data);
                return; // skip persistState — projects are derived read-only data
            case 'loadProjectEntries':
                this.handleLoadProjectEntries(data);
                return; // skip persistState — read-only
            case 'reassignEntry':
                this.handleReassignEntry(data);
                return; // persists itself
            case 'addProject':
                this.handleAddProject(data);
                return; // persists itself once the project-task is saved
            case 'updateProject':
                this.handleUpdateProject(data);
                return; // persists itself
            case 'deleteProject':
                this.handleDeleteProject(data);
                return; // persists itself
            case 'linkProjectTask':
                this.handleLinkProjectTask(data);
                return; // persists itself
            case 'loadTask':
                this.handleLoadTask(data);
                return; // skip persistState — read-only
            default:
                console.log('Unhandled event type:', type);
        }

        // Persist state after each change
        this.persistState();
    }

    handleNewEntry({ task, annotation, start, end }) {
        this.newEntry.value = { task, annotation, start, end };
        if (!task || !task.trim()) return;
        const currentTask = this.tasks.value.find(x => x.exid === task);

        if (!currentTask) {
            const newTask = { exid: task, description: task, id: Date.now(), creationDate: new Date(), mostRecentEntry: new Date(), total: 0, lastModified: new Date() };
            this.tasks.value = [...this.tasks.value, newTask];
            this.currentTask.value = newTask;
        } else {
            this.currentTask.value = currentTask;
        }

        this.tasks.value = this.tasks.value.map(x => ({
            ...x,
            timingState: x.exid === task ? "start" : "stop"
        }));
    }

    handleClearNewEntry() {
        this.newEntry.value = {};
        this.currentTask.value = {};
    }

    async handleChangedEntry({ id, task, annotation, start, end }) {
        let entries = [...this.entries.value];

        if (id) {
            // Update existing entry
            entries = entries.map(x => x.id === id
                ? { ...x, task, annotation, start, end, lastModified: new Date() }
                : x
            );
        } else {
            // Create new entry with time snapping
            let snappedStart = start;
            if (entries.length > 0 && start) {
                const mostRecentEntry = findMostRecentEntryByEndTime(entries);
                if (mostRecentEntry && mostRecentEntry.end) {
                    const gapInMinutes = (start.getTime() - mostRecentEntry.end.getTime()) / (60 * 1000);
                    if (gapInMinutes > 0 && gapInMinutes <= this.settings.value.timeSnapThreshold) {
                        snappedStart = new Date(mostRecentEntry.end);
                    }
                }
            }

            entries = [...entries, {
                id: Date.now(),
                task,
                annotation,
                start: snappedStart,
                end,
                lastModified: new Date()
            }];

            this.newEntry.value = {};
            this.tasks.value = this.tasks.value.map(x =>
                x.exid === task ? { ...x, timingState: "stop" } : x
            );
        }

        // Sort and calculate gaps
        entries = sortByStart(entries);
        entries = calculateGaps(entries);

        await this.ensureTask(task);

        this.entries.value = entries;
        this.recalculateTaskTotals();
        this.recalculateTotals();
    }

    /** Adds a task to today's list if it isn't there yet, preserving its stored timestamp when known. */
    async ensureTask(task) {
        if (!task || !task.trim() || this.tasks.value.find(t => t.exid === task)) return;

        // Load task from database if it exists (preserve timestamp)
        const db = await TimesheetDB();
        const allTasks = await db.getAllTasks();
        const existingTask = allTasks.find(t => t.exid === task);

        this.tasks.value = [...this.tasks.value, existingTask
            // Load existing task with original timestamp
            ? existingTask
            // Create new task with today's timestamp
            : { exid: task, description: task, id: Date.now(), lastModified: new Date() }];
    }

    /**
     * Fills an unaccounted stretch of the day with one entry covering it exactly.
     * Unlike handleChangedEntry this skips timeSnapThreshold: the bounds come from
     * the neighbouring entries, so they are already exact.
     */
    async handleFillGap({ task, start, end }) {
        if (!task || !String(task).trim()) return;
        const gapStart = start instanceof Date ? start : new Date(start);
        const gapEnd = end instanceof Date ? end : new Date(end);
        if (isNaN(gapStart) || isNaN(gapEnd) || gapEnd <= gapStart) return;

        let entries = [...this.entries.value, {
            id: Date.now(),
            task,
            annotation: '',
            start: gapStart,
            end: gapEnd,
            lastModified: new Date()
        }];

        entries = sortByStart(entries);
        entries = calculateGaps(entries);

        await this.ensureTask(task);

        this.entries.value = entries;
        this.recalculateTaskTotals();
        this.recalculateTotals();
    }

    handleDeleteEntry({ id }) {
        const entryToDelete = this.entries.value.find(x => x.id === id);
        if (entryToDelete) {
            this.deleted.value = [...this.deleted.value, entryToDelete];
        }
        this.entries.value = this.entries.value.filter(x => x.id !== id);
        this.recalculateTotals();
    }

    handleStartTask({ exid }) {
        // Stop current task if running
        if (this.newEntry.value.start) {
            this.entries.value = [...this.entries.value, {
                ...this.newEntry.value,
                id: Date.now(),
                end: new Date(),
                lastModified: new Date()
            }];
        }

        // Start new task
        this.newEntry.value = {
            task: exid,
            annotation: "Working...",
            start: new Date(),
            end: null
        };

        this.tasks.value = this.tasks.value.map(x => {
            if (x.exid !== exid) return { ...x, timingState: "stop" };
            const statusUpdate = x.status !== "complete"
                ? { status: "in-progress", lastModified: new Date() }
                : {};
            // Starting a task scheduled for later starts it today
            return { ...startedToday(x), timingState: "start", ...statusUpdate };
        });
        this.currentTask.value = this.tasks.value.find(x => x.exid === exid) || {};
        // Started from Upcoming: it now starts today
        if (this.upcomingTasks.value.some(t => String(t.exid) === String(exid))) {
            this.upcomingTasks.value = this.upcomingTasks.value.filter(t => String(t.exid) !== String(exid));
        }
    }

    handleStopTask({ exid }) {
        if (this.newEntry.value.start) {
            let snappedStart = this.newEntry.value.start;
            const entries = this.entries.value;

            if (entries.length > 0) {
                const mostRecentEntry = findMostRecentEntryByEndTime(entries);
                if (mostRecentEntry && mostRecentEntry.end) {
                    const gapInMinutes = (snappedStart.getTime() - mostRecentEntry.end.getTime()) / (60 * 1000);
                    if (gapInMinutes > 0 && gapInMinutes <= this.settings.value.timeSnapThreshold) {
                        snappedStart = new Date(mostRecentEntry.end);
                    }
                }
            }

            let newEntries = [...entries, {
                ...this.newEntry.value,
                start: snappedStart,
                id: Date.now(),
                end: new Date(),
                lastModified: new Date()
            }];

            newEntries = sortByStart(newEntries);
            newEntries = calculateGaps(newEntries);
            this.entries.value = newEntries;
            this.newEntry.value = {};
        }

        this.currentTask.value = {};
        this.tasks.value = this.tasks.value.map(x => ({
            ...x,
            timingState: x.exid === exid ? "stop" : x.timingState
        }));

        this.recalculateTaskTotals();
        this.recalculateTotals();
    }

    // scheduled/due come from the add form's date pickers and override t:/due: typed in the raw text
    async handleAddTask({ raw, exid: providedExid, client: providedClient, estimate: providedEstimate, project: providedProject, scheduled: providedScheduled, due: providedDue }) {
        // Extract todo.txt priority notation e.g. "(A) task description"
        const priorityMatch = (raw || '').match(/^\(([A-Z])\)\s*/);
        const inputPriority = priorityMatch ? priorityMatch[1] : undefined;
        const rawWithoutPriority = priorityMatch ? (raw || '').slice(priorityMatch[0].length) : (raw || '');

        // Extract all known patterns from raw input
        const { projects: rawProjects, rest } = extractProjects(rawWithoutPriority);
        const [exid, context, client, due, estimate, description] = extract(
            [/#(\w+)/, /@(\S+)/, /\bclient:(\w+)/, /\bdue:(\S+)/, /\bestimate:(\S+)/],
            rest
        );
        // Add form's Project field ("+a +b", or plain text = one project) adds to +tags typed in the raw text
        const projects = [...new Set([...rawProjects, ...parseProjectInput(providedProject)])];
        const taskExid = String(providedExid || exid || Date.now());
        const taskClient = providedClient || client;
        const taskEstimate = String(providedEstimate || estimate || '');
        const taskDue = String(providedDue || due || '').trim();

        // Extract any additional key:value metadata and clean description
        const metadata = {};
        const knownKeys = new Set(['client', 'due', 'estimate']);
        const metadataPattern = /\b(\w+):(\S+)/g;
        let metaMatch;
        let cleanDescription = description || '';

        while ((metaMatch = metadataPattern.exec(description || '')) !== null) {
            const key = metaMatch[1];
            const value = metaMatch[2];

            // Collect unknown metadata
            if (!knownKeys.has(key)) {
                metadata[key] = value;
            }

            // Remove ALL key:value patterns from description (both known and unknown)
            cleanDescription = cleanDescription.replace(metaMatch[0], '');
        }

        // Clean up description (remove extra spaces)
        cleanDescription = cleanDescription.trim().replace(/\s+/g, ' ');

        // Picked start date wins over typed t: (withSchedule moves it to task.scheduled)
        if (isIsoDate(providedScheduled)) metadata.t = providedScheduled;

        // Check if task with this exid already exists
        const existingTaskIndex = this.tasks.value.findIndex(t => t.exid === taskExid);

        if (existingTaskIndex !== -1) {
            // Update existing task with new info
            this.tasks.value = this.tasks.value.map((task, index) =>
                index === existingTaskIndex
                    ? withSchedule({
                        ...task,
                        client: taskClient || task.client,
                        projects: projects.length ? projects : taskProjects(task),
                        context: context || task.context,
                        estimate: taskEstimate || task.estimate || '',
                        due: taskDue || task.due || '',
                        description: cleanDescription || task.description,
                        ...(inputPriority !== undefined ? { priority: inputPriority } : {}),
                        ...(Object.keys(metadata).length > 0 ? { metadata: { ...task.metadata, ...metadata } } : {}),
                        lastModified: new Date()
                    })
                    : task
            );

            // Update task lists for datalist components
            const updatedTask = this.tasks.value[existingTaskIndex];
            this.todaysTasks.value = this.todaysTasks.value.map(t =>
                t.exid === taskExid ? updatedTask : t
            );
            this.allTasksWithDeleted.value = this.allTasksWithDeleted.value.map(t =>
                t.exid === taskExid ? updatedTask : t
            );
        } else {
            // Check if this task exists in DB but was archived
            const db = await TimesheetDB();
            const allTasks = await db.getAllTasks();
            const archivedTask = allTasks.find(t => t.exid === taskExid && t.archived);

            if (archivedTask) {
                // Unarchive the existing task and add back to today's list
                await db.unarchiveTask(taskExid);
                const restoredTask = withSchedule({
                    ...archivedTask,
                    archived: false,
                    client: taskClient || archivedTask.client,
                    projects: projects.length ? projects : taskProjects(archivedTask),
                    context: context || archivedTask.context,
                    estimate: taskEstimate || archivedTask.estimate || '',
                    due: taskDue || archivedTask.due || '',
                    description: cleanDescription || archivedTask.description,
                    ...(Object.keys(metadata).length > 0 ? { metadata: { ...archivedTask.metadata, ...metadata } } : {}),
                    lastModified: new Date()
                });
                this.tasks.value = [...this.tasks.value, restoredTask];
                this.todaysTasks.value = [restoredTask, ...this.todaysTasks.value];
            } else {
                // Add new task
                const newTask = withSchedule({
                    exid: taskExid,
                    client: taskClient,
                    projects,
                    context: context || '',
                    estimate: taskEstimate,
                    due: taskDue,
                    description: cleanDescription,
                    ...(inputPriority !== undefined ? { priority: inputPriority } : {}),
                    ...(Object.keys(metadata).length > 0 ? { metadata } : {}),
                    creationDate: new Date(),
                    id: Date.now(),
                    mostRecentEntry: new Date(),
                    lastModified: new Date()
                });

                this.tasks.value = [...this.tasks.value, newTask];

                // Update task lists for datalist components
                this.todaysTasks.value = [newTask, ...this.todaysTasks.value];
                this.allTasksWithDeleted.value = [newTask, ...this.allTasksWithDeleted.value];
            }
        }

        // Update clients list
        if (taskClient) {
            const clientNames = new Set(this.clients.value.map(c => c.name));
            if (!clientNames.has(taskClient)) {
                this.clients.value = [...this.clients.value, { name: taskClient }];
            }
        }

        // Added with a later start (t:YYYY-MM-DD): goes to Upcoming
        await this._moveFutureTasksOff();
    }

    handleAddTasks({ tasks: taskInputs }) {
        const newTasks = [];
        const updatedTasks = [];
        const newClients = new Set(this.clients.value.map(c => c.name));
        const addedClients = [];

        for (const { raw } of taskInputs) {
            // Extract todo.txt priority notation e.g. "(A) task description"
            const priorityMatch = (raw || '').match(/^\(([A-Z])\)\s*/);
            const inputPriority = priorityMatch ? priorityMatch[1] : undefined;
            const rawWithoutPriority = priorityMatch ? (raw || '').slice(priorityMatch[0].length) : (raw || '');

            // Extract all known patterns from raw input
            const { projects, rest } = extractProjects(rawWithoutPriority);
            const [exid, context, client, due, estimate, description] = extract(
                [/#(\w+)/, /@(\S+)/, /\bclient:(\w+)/, /\bdue:(\S+)/, /\bestimate:(\S+)/],
                rest
            );
            const taskExid = String(exid || Date.now() + newTasks.length);
            const taskClient = client || '';

            // Extract any additional key:value metadata
            const metadata = {};
            const knownKeys = new Set(['client', 'due', 'estimate']);
            const metadataPattern = /\b(\w+):(\S+)/g;
            let metaMatch;
            let cleanDescription = description || '';

            while ((metaMatch = metadataPattern.exec(description || '')) !== null) {
                const key = metaMatch[1];
                const value = metaMatch[2];
                if (!knownKeys.has(key)) {
                    metadata[key] = value;
                    // Remove this metadata from description
                    cleanDescription = cleanDescription.replace(metaMatch[0], '');
                }
            }

            // Clean up description (remove extra spaces)
            cleanDescription = cleanDescription.trim().replace(/\s+/g, ' ');

            // Check if task with this exid already exists
            const existingTask = this.tasks.value.find(t => t.exid === taskExid);

            if (existingTask) {
                // Update existing task with new info
                updatedTasks.push(withSchedule({
                    ...existingTask,
                    client: taskClient || existingTask.client,
                    projects: projects.length ? projects : taskProjects(existingTask),
                    context: context || existingTask.context,
                    estimate: estimate || existingTask.estimate || '',
                    due: due || existingTask.due || '',
                    description: cleanDescription || existingTask.description,
                    ...(inputPriority !== undefined ? { priority: inputPriority } : {}),
                    ...(Object.keys(metadata).length > 0 ? { metadata: { ...existingTask.metadata, ...metadata } } : {}),
                    lastModified: new Date()
                }));
            } else {
                // Add new task
                newTasks.push(withSchedule({
                    exid: taskExid,
                    client: taskClient,
                    projects,
                    context: context || '',
                    estimate: estimate || '',
                    due: due || '',
                    description: cleanDescription,
                    ...(inputPriority !== undefined ? { priority: inputPriority } : {}),
                    ...(Object.keys(metadata).length > 0 ? { metadata } : {}),
                    creationDate: new Date(),
                    id: Date.now() + newTasks.length,
                    mostRecentEntry: new Date(),
                    lastModified: new Date()
                }));
            }

            if (taskClient && !newClients.has(taskClient)) {
                newClients.add(taskClient);
                addedClients.push({ name: taskClient });
            }
        }

        // Apply updates to existing tasks and add new tasks
        let updatedTasksValue = this.tasks.value.map(task => {
            const updated = updatedTasks.find(u => u.exid === task.exid);
            return updated || task;
        });

        this.tasks.value = [...updatedTasksValue, ...newTasks];

        // Update task lists for datalist components
        if (newTasks.length > 0) {
            this.todaysTasks.value = [...newTasks, ...this.todaysTasks.value];
            this.allTasksWithDeleted.value = [...newTasks, ...this.allTasksWithDeleted.value];
        }

        // Update existing tasks in datalist components
        if (updatedTasks.length > 0) {
            this.todaysTasks.value = this.todaysTasks.value.map(t => {
                const updated = updatedTasks.find(u => u.exid === t.exid);
                return updated || t;
            });
            this.allTasksWithDeleted.value = this.allTasksWithDeleted.value.map(t => {
                const updated = updatedTasks.find(u => u.exid === t.exid);
                return updated || t;
            });
        }

        if (addedClients.length) {
            this.clients.value = [...this.clients.value, ...addedClients];
        }

        // Tasks added with a later start (t:YYYY-MM-DD) go to Upcoming
        this._moveFutureTasksOff().catch(e => console.error('Failed to move scheduled tasks:', e));
    }

    async handleArchiveTask({ exid }) {
        // Stop timer if this task is currently timing
        if (this.newEntry.value.task === exid) {
            this.handleStopTask({ exid });
        }

        // Remove from today's tasks signal
        this.tasks.value = this.tasks.value.filter(x => x.exid !== exid);

        // Update task lists
        this.todaysTasks.value = this.todaysTasks.value.filter(x => x.exid !== exid);

        // Persist archived flag directly to DB
        const db = await TimesheetDB();
        await db.archiveTask(exid);
    }

    async handleFilterTasks({ query, fields = {} }) {
        this.filterFields.value = fields;
        this.filterQuery.value = query || '';
        if (!query?.trim()) {
            this.archivedSearchResults.value = [];
            return;
        }
        const db = await TimesheetDB();
        const results = await db.searchArchivedTasks(query.trim(), 20, fields);
        // A newer search (or a cleared one) may have started meanwhile
        if (this.filterQuery.value === query && this.filterFields.value === fields) this.archivedSearchResults.value = results;
    }

    async handleAddArchivedToToday({ exid }) {
        const db = await TimesheetDB();
        const allTasks = await db.getAllTasks();
        const task = allTasks.find(t => t.exid === exid);
        if (!task) return;
        const restoredTask = { ...task, archived: false, lastModified: new Date() };
        await db.updateTask(restoredTask, { preserveTimestamp: false });
        this.tasks.value = [...this.tasks.value, restoredTask];
        this.todaysTasks.value = [restoredTask, ...this.todaysTasks.value];
        this.filterQuery.value = '';
        this.archivedSearchResults.value = [];
    }

    handleDeleteTask({ exid }) {
        const taskToDelete = this.tasks.value.find(x => x.exid === exid);
        if (taskToDelete) {
            this.deletedTasks.value = [...this.deletedTasks.value, taskToDelete];

            // Update task lists: remove from today's tasks and move to end of allTasksWithDeleted
            this.todaysTasks.value = this.todaysTasks.value.filter(x => x.exid !== exid);

            // Mark as deleted in allTasksWithDeleted list
            const deletedTask = { ...taskToDelete, deleted: true };
            const nonDeleted = this.allTasksWithDeleted.value.filter(x => x.exid !== exid && !x.deleted);
            const deleted = this.allTasksWithDeleted.value.filter(x => x.deleted);
            this.allTasksWithDeleted.value = [...nonDeleted, ...deleted, deletedTask];
        }
        this.tasks.value = this.tasks.value.filter(x => x.exid !== exid);
    }

    handleTaskPriorityChanged({ exid, priority }) {
        this.tasks.value = this.tasks.value.map(x =>
            x.exid === exid ? { ...x, priority: priority || undefined, lastModified: new Date() } : x
        );
    }

    // Edit task properties from the task detail screen. Blank values clear the field.
    // `scheduled` (YYYY-MM-DD start date) is only changed when given: '' clears it.
    async handleUpdateTask({ exid, description, project, projects, context, client, due, estimate, priority, scheduled }) {
        const clean = (value, sigil) => String(value ?? '').trim().replace(sigil, '');
        const changes = {
            description: clean(description),
            projects: Array.isArray(projects) ? projects.filter(Boolean) : parseProjectInput(project),
            context: clean(context, /^@/).replace(/\s+/g, '_'),
            client: clean(client).replace(/\s+/g, '_'),
            due: clean(due),
            estimate: clean(estimate),
            priority: clean(priority).toUpperCase().slice(0, 1) || undefined,
            lastModified: new Date()
        };
        const matches = t => String(t.exid) === String(exid);
        const reschedule = t => scheduled === undefined ? t : scheduleOn(t, clean(scheduled));
        const applyChanges = t => matches(t) ? reschedule({ ...t, ...changes }) : t;
        const inToday = this.tasks.value.some(matches);
        const upcoming = this.upcomingTasks.value.find(matches);
        this.tasks.value = this.tasks.value.map(applyChanges);
        this.todaysTasks.value = this.todaysTasks.value.map(applyChanges);
        this.allTasksWithDeleted.value = this.allTasksWithDeleted.value.map(applyChanges);

        if (changes.client && !this.clients.value.some(c => c.name === changes.client)) {
            this.clients.value = [...this.clients.value, { name: changes.client }];
        }

        try {
            // persistState only saves today's list: write other tasks (e.g. project-tasks, upcoming) directly
            if (!inToday) {
                const updated = this.allTasksWithDeleted.value.find(matches) || (upcoming && applyChanges(upcoming));
                if (!updated) return;
                const db = await TimesheetDB();
                await db.updateTask(updated);
                // Its start date has arrived, or an upcoming task lost its date: it joins today's list
                if (isScheduledDue(updated) || (upcoming && !isFutureScheduled(updated))) {
                    await this._addOpenTasksToToday(db, [updated.exid]);
                }
                if (upcoming || scheduledDate(updated)) this.upcomingTasks.value = await this._loadUpcomingTasks(db);
                return;
            }
            // Rescheduled for later: off today's list, onto Upcoming
            await this._moveFutureTasksOff();
        } catch (e) {
            console.error('Failed to update task:', e);
        }
    }

    handleTaskComplete({ exid, complete }) {
        // Keep status in sync with complete, otherwise a stale status (e.g. in-progress) wins on render
        const status = complete ? "complete" : "not-started";
        this.tasks.value = this.tasks.value.map(x =>
            x.exid === exid ? { ...x, complete, status, synced: complete, lastModified: new Date() } : x
        );
        this.entries.value = this.entries.value.map(x =>
            x.task === exid ? { ...x, synced: complete } : x
        );
    }

    handleTaskStatusChanged({ exid, status }) {
        const complete = status === "complete";
        this.tasks.value = this.tasks.value.map(x =>
            x.exid === exid ? { ...x, status, complete, synced: complete, lastModified: new Date() } : x
        );
        this.entries.value = this.entries.value.map(x =>
            x.task === exid ? { ...x, synced: complete } : x
        );
    }

    handleTaskSyncChanged({ exid, synced }) {
        this.tasks.value = this.tasks.value.map(x =>
            x.exid === exid ? { ...x, synced, lastModified: new Date() } : x
        );
        this.entries.value = this.entries.value.map(x =>
            x.task === exid ? { ...x, synced } : x
        );
    }

    handleUpdateSettings(data) {
        this.settings.value = { ...this.settings.value, ...data };
        if (data.timeSnapThreshold !== undefined) {
            this.timeSnapThreshold.value = data.timeSnapThreshold;
        }
    }

    handleImport({ data }) {
        const imported = JSON.parse(data);
        if (Array.isArray(imported)) {
            const newEntries = imported.map(x => ({
                ...x,
                id: x.id ? x.id.toString() + Date.now().toString() : Date.now(),
                task: x.task || (x.tags ? x.tags.join('_') : 'imported'),
                annotation: x.annotation || (x.tags ? x.tags.join(' ') : 'Imported ' + new Date()),
                start: new Date(x.start),
                end: new Date(x.end),
                lastModified: new Date()
            }));
            this.entries.value = [...this.entries.value, ...newEntries];
        }
        this.recalculateTotals();
    }

    async handleLoadPreviousDay() {
        if (this.noMoreEntries.value) return;

        try {
            const db = await TimesheetDB();
            // Determine search start: use the oldest date from previously loaded days, or today
            const days = this.historicalDays.value;
            const searchFrom = days.length > 0
                ? new Date(days[days.length - 1].date)
                : new Date();

            const prevDate = await db.getPreviousDayWithEntries(searchFrom);

            if (!prevDate) {
                this.noMoreEntries.value = true;
                return;
            }

            const entries = await db.getEntriesByDay(prevDate);
            const taskExids = [...new Set(entries.map(e => e.task))];
            const tasks = await db.getTasksByExids(taskExids);

            // Calculate totals per task for this day
            const taskTotals = {};
            let dayTotal = 0;
            for (const entry of entries) {
                if (entry.start && entry.end) {
                    const dur = calcDuration({ start: new Date(entry.start), end: new Date(entry.end) });
                    taskTotals[entry.task] = (taskTotals[entry.task] || 0) + dur;
                    dayTotal += dur;
                }
            }

            const dateKey = prevDate.toISOString().slice(0, 10);

            this.historicalDays.value = [...this.historicalDays.value, {
                date: prevDate,
                dateKey,
                entries,
                tasks,
                taskTotals,
                dayTotal
            }];
        } catch (e) {
            console.error('Failed to load previous day:', e);
        }
    }

    // Recomputes projectTags / projectTaskExids from in-memory tasks (only reassigns on change)
    refreshProjectTags() {
        // Today's copy of a task wins over the recent-tasks copy
        const today = new Set(this.tasks.value.map(t => String(t?.exid)));
        const tasks = [...this.tasks.value, ...this.allTasksWithDeleted.value.filter(t => t && !t.deleted && !today.has(String(t.exid)))];
        const owners = projectOwners(tasks);
        const tags = [...new Set([...tasks.flatMap(taskProjects), ...Object.keys(owners)].filter(Boolean))].sort();
        const exids = Object.values(owners).map(t => String(t.exid)).sort();
        if (tags.join('\n') !== this.projectTags.value.join('\n')) this.projectTags.value = tags;
        if (exids.join('\n') !== this.projectTaskExids.value.join('\n')) this.projectTaskExids.value = exids;
    }

    // Re-request browser permission for linked files (must run from a click), then sync
    async handleGrantFileAccess() {
        const { todoHandle, doneHandle } = await getLinkedFiles();
        for (const handle of [todoHandle, doneHandle].filter(Boolean)) {
            await verifyPermission(handle, { request: true });
        }
        await this.syncFiles();
    }

    // Builds project summaries from every non-deleted task (incl. archived) and all-time tracked hours
    async handleLoadProjects({ offset } = {}) {
        try {
            if (Number.isInteger(offset)) this.projectsOffset.value = offset;
            const db = await TimesheetDB();
            // Today's in-memory tasks win over (possibly not yet persisted) DB copies
            const { all: allTasks } = await this.knownTasks(db);
            const relevant = allTasks.filter(t => taskProjects(t).length || isProjectTask(t));
            const isOpen = (t) => !t.deleted && !t.complete && t.status !== 'complete' && !isProjectTask(t);
            const byDescription = (a, b) => String(a.description || a.exid).localeCompare(String(b.description || b.exid));
            const open = allTasks.filter(isOpen);
            this.linkableTasks.value = [
                ...open.filter(t => !taskProjects(t).length).sort(byDescription),
                ...open.filter(t => taskProjects(t).length).sort(byDescription)
            ];
            // Today's in-memory entries win over (possibly not yet persisted) DB copies
            const exids = new Set(relevant.map(t => String(t.exid)).filter(Boolean));
            const today = this.entries.value.filter(e => exids.has(String(e.task)));
            const todayIds = new Set(today.map(e => e.id));
            const entries = [...today, ...(await db.getEntriesByTasks([...exids])).filter(e => !todayIds.has(e.id))]
                .filter(e => e.start && e.end);
            const hoursByExid = entries.reduce((totals, e) => ({
                ...totals,
                [e.task]: (totals[e.task] || 0) + calcDuration({ start: new Date(e.start), end: new Date(e.end) })
            }), {});
            const lastEntryByExid = entries.reduce((latest, e) => {
                const end = new Date(e.end);
                return end > (latest[e.task] || 0) ? { ...latest, [e.task]: end } : latest;
            }, {});
            this.projects.value = buildProjects(relevant, hoursByExid, lastEntryByExid);
        } catch (e) {
            console.error('Failed to load projects:', e);
        }
    }

    // Loads completed entries logged on a task (DB plus today's in-memory entries), newest first
    // Loads completed entries logged on the project-task owning `tag`
    async handleLoadProjectEntries({ tag } = {}) {
        this._projectEntriesTag = tag ? String(tag) : '';
        if (!this._projectEntriesTag) {
            this.projectEntries.value = [];
            return;
        }
        try {
            const db = await TimesheetDB();
            const owner = projectOwners(await db.getAllTasks())[this._projectEntriesTag];
            if (!owner) {
                this.projectEntries.value = [];
                return;
            }
            const exid = String(owner.exid);
            const mine = (e) => String(e.task) === exid && e.start && e.end;
            const today = this.entries.value.filter(mine);
            const todayIds = new Set(today.map(e => e.id));
            const stored = (await db.getEntriesByTasks([exid])).filter(e => mine(e) && !todayIds.has(e.id));
            this.projectEntries.value = [...today, ...stored].sort((a, b) => new Date(b.start) - new Date(a.start));
        } catch (e) {
            console.error('Failed to load project entries:', e);
        }
    }

    // Moves a whole entry to another task (e.g. uncategorized project time to a member task)
    async handleReassignEntry({ id, task } = {}) {
        const target = String(task ?? '').trim();
        if (!id || !target) return;
        try {
            const inToday = this.entries.value.find(e => e.id === id);
            let from;
            if (inToday) {
                from = inToday.task;
                this.entries.value = this.entries.value.map(e => e.id === id ? { ...e, task: target, lastModified: new Date() } : e);
                await this.ensureTask(target);
                this.recalculateTaskTotals();
                this.recalculateTotals();
                await this.persistState();
            } else {
                const db = await TimesheetDB();
                const entry = this.projectEntries.value.find(e => e.id === id)
                    || (await db.getAllEntries()).find(e => e.id === id);
                if (!entry) return;
                from = entry.task;
                await db.updateEntry({ ...entry, task: target });
                this.scheduleFileSync();
            }
            await this.refreshTaskPastTotals([from, target]);
            await this.handleLoadProjects();
            if (this._projectEntriesTag) await this.handleLoadProjectEntries({ tag: this._projectEntriesTag });
        } catch (e) {
            console.error('Failed to reassign entry:', e);
        }
    }

    // Creates a project as its project-task (marked `project:<tag>`). The task already owning the tag, else a
    // task whose exid is the tag, becomes/stays the project-task; otherwise a new task (exid = tag) is added.
    // Given due/parent/description fill in or replace its values.
    async handleAddProject({ name, due, parent, description, estimate } = {}) {
        const clean = (value) => String(value ?? '').trim().replace(/^\+/, '').replace(/\s+/g, '_');
        const tag = clean(name);
        if (!tag) return;
        const parentTag = clean(parent);
        const dueDate = String(due ?? '').trim();
        const text = String(description ?? '').trim();
        const toProjectTask = (task) => markProjectTask({
            ...task,
            ...(parentTag && parentTag !== tag ? { projects: [parentTag] } : {}),
            ...(dueDate ? { due: dueDate } : {}),
            ...(text ? { description: text } : {}),
            lastModified: new Date()
        }, tag);
        try {
            const db = await TimesheetDB();
            const stored = await db.getAllTasks();
            const today = new Set(this.tasks.value.map(t => String(t.exid)));
            const all = [...this.tasks.value, ...stored.filter(t => !today.has(String(t.exid)))];
            const target = projectOwners(all)[tag] || all.find(t => String(t.exid) === tag);
            const exid = String(target?.exid ?? tag);
            const applyChanges = (t) => String(t.exid) === exid ? toProjectTask(t) : t;
            if (target && !today.has(exid)) {
                // Not on today's list: update in place so it stays off it
                await db.updateTask(toProjectTask(target));
            } else {
                if (!target) {
                    await this.handleAddTask({ raw: text || projectName(tag), exid, estimate: String(estimate ?? '').trim() });
                }
                this.tasks.value = this.tasks.value.map(applyChanges);
                this.todaysTasks.value = this.todaysTasks.value.map(applyChanges);
            }
            this.allTasksWithDeleted.value = this.allTasksWithDeleted.value.map(applyChanges);
            await this.persistState();
            await this.handleLoadProjects();
        } catch (e) {
            console.error('Failed to add project:', e);
        }
    }

    // Every non-deleted task: today's in-memory list first, then stored tasks (incl. archived)
    async knownTasks(db) {
        const today = new Set(this.tasks.value.map(t => String(t.exid)));
        const stored = (await db.getAllTasks()).filter(t => !today.has(String(t.exid)));
        return { today, all: [...this.tasks.value.filter(t => !t.deleted), ...stored] };
    }

    // Applies `change` to every known task matching `predicate`: today's tasks via signals
    // (saved by persistState), the rest written straight to the DB so they stay off today's list
    async changeTasks(predicate, change) {
        const db = await TimesheetDB();
        const { today, all } = await this.knownTasks(db);
        const changed = new Map(all.filter(predicate)
            .map(t => [String(t.exid), { ...change(t), lastModified: new Date() }]));
        if (!changed.size) return [];
        for (const [exid, task] of changed) if (!today.has(exid)) await db.updateTask(task);
        const apply = (t) => changed.get(String(t?.exid)) || t;
        this.tasks.value = this.tasks.value.map(apply);
        this.todaysTasks.value = this.todaysTasks.value.map(apply);
        this.allTasksWithDeleted.value = this.allTasksWithDeleted.value.map(apply);
        return [...changed.values()];
    }

    // Project page edit: rename (retags every task, project-task and sub-project) and/or due date
    async handleUpdateProject({ tag, name, due } = {}) {
        const oldTag = String(tag ?? '').trim();
        if (!oldTag) return;
        const wanted = String(name ?? '').trim().replace(/^\+/, '').replace(/\s+/g, '_');
        // Same display name (e.g. `a-b` shown as "a b") is not a rename
        const newTag = wanted && projectName(wanted) !== projectName(oldTag) ? wanted : oldTag;
        this.projectError.value = '';
        try {
            if (newTag !== oldTag) {
                const { all } = await this.knownTasks(await TimesheetDB());
                if (all.some(t => taskProjects(t).includes(newTag) || projectTaskTag(t) === newTag)) {
                    this.projectError.value = `A project named "${projectName(newTag)}" already exists.`;
                    return;
                }
                await this.changeTasks(
                    t => taskProjects(t).includes(oldTag) || projectTaskTag(t) === oldTag,
                    t => ({
                        ...t,
                        projects: [...new Set(taskProjects(t).map(p => p === oldTag ? newTag : p))],
                        ...(projectTaskTag(t) === oldTag ? { metadata: { ...t.metadata, project: newTag } } : {})
                    }));
            }
            if (due !== undefined) {
                const dueDate = String(due ?? '').trim();
                const { all } = await this.knownTasks(await TimesheetDB());
                const owner = projectOwners(all)[newTag];
                if (owner) {
                    await this.changeTasks(t => String(t.exid) === String(owner.exid), ({ due: _, ...t }) =>
                        dueDate ? { ...t, due: dueDate } : t);
                } else if (dueDate) {
                    // Tag-only project: give it a project-task to hold the due date
                    await this.handleAddProject({ name: newTag, due: dueDate });
                }
            }
            await this.persistState();
            await this.handleLoadProjects();
        } catch (e) {
            console.error('Failed to update project:', e);
        }
    }

    // Deletes a project: its +tag comes off every task (members stay; sub-projects become top-level),
    // its project-task is soft-deleted (time entries kept) and other claims on the tag are dropped
    async handleDeleteProject({ tag } = {}) {
        const target = String(tag ?? '').trim();
        if (!target) return;
        try {
            const db = await TimesheetDB();
            const { today, all } = await this.knownTasks(db);
            const owner = projectOwners(all)[target];
            const ownerExid = owner ? String(owner.exid) : null;
            await this.changeTasks(
                t => String(t.exid) !== ownerExid && (taskProjects(t).includes(target) || projectTaskTag(t) === target),
                ({ metadata, ...t }) => {
                    const { project, ...rest } = metadata || {};
                    return {
                        ...t,
                        projects: taskProjects(t).filter(p => p !== target),
                        ...(metadata ? { metadata: project === target ? rest : metadata } : {})
                    };
                });
            if (ownerExid) {
                if (this.newEntry.value.task === ownerExid) this.handleStopTask({ exid: ownerExid });
                if (today.has(ownerExid)) {
                    this.handleDeleteTask({ exid: ownerExid });
                } else {
                    await db.deleteTask(ownerExid);
                    this.allTasksWithDeleted.value = this.allTasksWithDeleted.value.map(t =>
                        String(t.exid) === ownerExid ? { ...t, deleted: true } : t);
                }
            }
            await this.persistState();
            await this.handleLoadProjects();
        } catch (e) {
            console.error('Failed to delete project:', e);
        }
    }

    // Adds an existing task to a project (keeps its other project tags)
    async handleLinkProjectTask({ exid, tag } = {}) {
        const project = String(tag ?? '').trim();
        if (!project || exid == null) return;
        try {
            await this.changeTasks(t => String(t.exid) === String(exid),
                t => ({ ...t, projects: [...new Set([...taskProjects(t), project])] }));
            await this.persistState();
            await this.handleLoadProjects();
        } catch (e) {
            console.error('Failed to link task to project:', e);
        }
    }

    // Status change for a task off today's list: written to the DB without joining today
    async handleOffTodayStatusChanged({ exid, status } = {}) {
        if (exid == null || !status) return;
        const complete = status === 'complete';
        try {
            await this.changeTasks(t => String(t.exid) === String(exid), t => ({ ...t, status, complete }));
            await this.handleLoadProjects();
        } catch (e) {
            console.error('Failed to change task status:', e);
        }
    }

    // Brings a stored task not held in memory (e.g. an old archived task) into allTasksWithDeleted
    async handleLoadTask({ exid } = {}) {
        const id = String(exid ?? '');
        const held = (t) => String(t.exid) === id;
        if (!id || this.tasks.value.some(held) || this.allTasksWithDeleted.value.some(held)) return;
        try {
            const [task] = await (await TimesheetDB()).getTasksByExids([id]);
            if (task && !this.allTasksWithDeleted.value.some(held)) {
                this.allTasksWithDeleted.value = [task, ...this.allTasksWithDeleted.value];
            }
        } catch (e) {
            console.error('Failed to load task:', e);
        }
    }

    async handleLoadStats({ weekOffset = 0, monthOffset = 0 } = {}) {
        try {
            const db = await TimesheetDB();
            const now = new Date();
            const workdays = this.settings.value?.workdays ?? [1, 2, 3, 4, 5];

            const sumHours = (entries) => entries.reduce((sum, e) => {
                if (!e.start || !e.end) return sum;
                return sum + calcDuration({ start: new Date(e.start), end: new Date(e.end) });
            }, 0);

            // Month range, shifted by monthOffset (0 = current month, -1 = previous month, ...)
            const isCurrentMonth = monthOffset === 0;
            const monthDate = new Date(now.getFullYear(), now.getMonth() + monthOffset, 1);
            const monthStart = new Date(monthDate.getFullYear(), monthDate.getMonth(), 1);
            const monthEnd = new Date(monthDate.getFullYear(), monthDate.getMonth() + 1, 0, 23, 59, 59, 999);
            const daysInMonth = monthEnd.getDate();
            const monthLabel = monthStart.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });

            // Week range (Monday-based), shifted by weekOffset weeks
            const isCurrentWeek = weekOffset === 0;
            const weekStart = new Date(now);
            weekStart.setDate(now.getDate() - ((now.getDay() + 6) % 7) + weekOffset * 7);
            weekStart.setHours(0, 0, 0, 0);
            const weekEnd = new Date(weekStart);
            weekEnd.setDate(weekStart.getDate() + 6);
            weekEnd.setHours(23, 59, 59, 999);
            const weekLabel =
                `${weekStart.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} – ` +
                `${weekEnd.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`;

            // Week and month are independent periods, so fetch each separately
            // (rather than deriving the week from the month's data, which only
            // worked because the current week always falls inside the current month).
            const [monthEntries, monthTasks, weekEntries, weekTasks] = await Promise.all([
                db.getEntriesByDateRange(monthStart, monthEnd),
                db.getTasksModifiedInRange(monthStart, monthEnd),
                db.getEntriesByDateRange(weekStart, weekEnd),
                db.getTasksModifiedInRange(weekStart, weekEnd)
            ]);

            const completedTasks = monthTasks.filter(t => t.complete);
            const completedWeekTasks = weekTasks.filter(t => t.complete);

            // Filter entries and tasks to workdays only for monthly/weekly totals
            const workdayMonthEntries = monthEntries.filter(e =>
                e.start && isWorkday(new Date(e.start), workdays));
            const workdayCompletedTasks = completedTasks.filter(t =>
                t.lastModified && isWorkday(new Date(t.lastModified), workdays));
            const workdayWeekEntries = weekEntries.filter(e =>
                e.start && isWorkday(new Date(e.start), workdays));
            const workdayCompletedWeekTasks = completedWeekTasks.filter(t =>
                t.lastModified && isWorkday(new Date(t.lastModified), workdays));

            // All-time hours for each completed task, to check it against its estimate
            const completedExids = [...workdayCompletedTasks, ...workdayCompletedWeekTasks].map(t => t.exid);
            const allTimeHours = (await db.getEntriesByTasks(completedExids)).reduce((totals, e) => {
                if (!e.start || !e.end) return totals;
                totals[e.task] = (totals[e.task] || 0) + calcDuration({ start: new Date(e.start), end: new Date(e.end) });
                return totals;
            }, {});
            const countEstimatesMet = (tasks) =>
                tasks.filter(t => isEstimateMet(allTimeHours[t.exid] || 0, t)).length;

            const monthlyHours = Math.round(sumHours(workdayMonthEntries) * 10) / 10;
            const monthlyTasksDone = workdayCompletedTasks.length;

            const weeklyHours = Math.round(sumHours(workdayWeekEntries) * 10) / 10;
            const weeklyTasksDone = workdayCompletedWeekTasks.length;

            // Running average hours per day: total / workdays that have logged time
            const dailyAverage = (entries) => {
                const daysWorked = new Set(entries
                    .filter(e => e.start && e.end)
                    .map(e => new Date(e.start).toDateString())).size;
                const averageHoursPerDay = daysWorked
                    ? Math.round(sumHours(entries) / daysWorked * 10) / 10 : 0;
                return { daysWorked, averageHoursPerDay };
            };

            // Count workdays in month
            let workdaysInMonth = 0;
            for (let d = 1; d <= daysInMonth; d++) {
                if (isWorkday(new Date(monthStart.getFullYear(), monthStart.getMonth(), d), workdays)) {
                    workdaysInMonth++;
                }
            }

            // Build daily chart data for workdays only. For the current month, only
            // up to today; for a past month, the full month.
            const lastChartDay = isCurrentMonth ? now.getDate() : daysInMonth;
            const dailyHours = [];
            const dailyCompletions = [];
            const dailyGaps = [];
            const dailyEstimateRate = [];
            for (let day = 1; day <= lastChartDay; day++) {
                const date = new Date(monthStart.getFullYear(), monthStart.getMonth(), day);
                if (!isWorkday(date, workdays)) continue;

                const dayStart = new Date(monthStart.getFullYear(), monthStart.getMonth(), day, 0, 0, 0, 0);
                const dayEnd   = new Date(monthStart.getFullYear(), monthStart.getMonth(), day, 23, 59, 59, 999);
                const dayEntries = monthEntries.filter(e =>
                    e.start && new Date(e.start) >= dayStart && new Date(e.start) <= dayEnd);

                dailyHours.push({ x: day, y: Math.round(sumHours(dayEntries) * 10) / 10 });

                const done = completedTasks.filter(t =>
                    t.lastModified && new Date(t.lastModified) >= dayStart &&
                    new Date(t.lastModified) <= dayEnd);
                dailyCompletions.push({ x: day, y: done.length });

                // Percent of tasks completed that day which came in on/under estimate
                if (done.length) {
                    dailyEstimateRate.push({ x: day, y: Math.round(countEstimatesMet(done) / done.length * 100) });
                }

                // Calculate gaps: sum of intervals between consecutive entries
                const sorted = [...dayEntries]
                    .filter(e => e.start && e.end)
                    .sort((a, b) => new Date(a.start) - new Date(b.start));
                let dayGap = 0;
                for (let i = 1; i < sorted.length; i++) {
                    const gapHours = calcDuration({
                        start: new Date(sorted[i - 1].end),
                        end: new Date(sorted[i].start)
                    });
                    if (gapHours > 0) dayGap += gapHours;
                }
                dailyGaps.push({ x: day, y: Math.round(dayGap * 10) / 10 });
            }

            const monthlyGaps = Math.round(
                dailyGaps.reduce((sum, d) => sum + d.y, 0) * 10
            ) / 10;

            this.weeklyStats.value = {
                hours: weeklyHours,
                ...dailyAverage(workdayWeekEntries),
                tasksCompleted: weeklyTasksDone,
                estimatesMet: countEstimatesMet(workdayCompletedWeekTasks),
                weekOffset,
                isCurrentWeek,
                weekLabel
            };
            this.monthlyStats.value = {
                hours: monthlyHours,
                ...dailyAverage(workdayMonthEntries),
                tasksCompleted: monthlyTasksDone,
                estimatesMet: countEstimatesMet(workdayCompletedTasks),
                dailyEstimateRate,
                gaps: monthlyGaps,
                dailyHours,
                dailyCompletions,
                dailyGaps,
                daysInMonth,
                workdaysInMonth,
                monthOffset,
                isCurrentMonth,
                monthLabel
            };

            this.monthlyTrend.value = await this.buildMonthlyTrend(db, now, workdays);
        } catch (e) {
            console.error('Failed to load stats:', e);
        }
    }

    // Tasks completed and % meeting their estimate for each of the last 12 months
    // (oldest first, ending with the current month). Always relative to today,
    // independent of the Stats page's month navigation.
    async buildMonthlyTrend(db, now, workdays) {
        const months = Array.from({ length: 12 }, (_, i) =>
            new Date(now.getFullYear(), now.getMonth() - 11 + i, 1));
        const rangeStart = months[0];
        const rangeEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);

        const completed = (await db.getTasksModifiedInRange(rangeStart, rangeEnd))
            .filter(t => t.complete && t.lastModified && isWorkday(new Date(t.lastModified), workdays));

        const allTimeHours = (await db.getEntriesByTasks(completed.map(t => t.exid))).reduce((totals, e) => {
            if (!e.start || !e.end) return totals;
            totals[e.task] = (totals[e.task] || 0) + calcDuration({ start: new Date(e.start), end: new Date(e.end) });
            return totals;
        }, {});

        return months.map(monthStart => {
            const year = monthStart.getFullYear();
            const month = monthStart.getMonth();
            const done = completed.filter(t => {
                const d = new Date(t.lastModified);
                return d.getFullYear() === year && d.getMonth() === month;
            });
            const estimatesMet = done.filter(t => isEstimateMet(allTimeHours[t.exid] || 0, t)).length;
            return {
                year,
                month,
                label: monthStart.toLocaleDateString(undefined, { month: 'short' }),
                tasksCompleted: done.length,
                estimatesMet,
                estimateRate: done.length ? Math.round(estimatesMet / done.length * 100) : null
            };
        });
    }

    recalculateTaskTotals() {
        const taskTotals = calculateTaskTotals(this.entries.value);
        this.tasks.value = mergeTasksWithTotals(this.tasks.value, taskTotals);
    }

    recalculateTotals() {
        const { durationTotal, durationTotalGaps } = calculateDurationTotals(this.entries.value);
        this.durationTotal.value = durationTotal;
        this.durationTotalGaps.value = durationTotalGaps;
    }

    // Persist state to storage
    async persistState({ fileSync = true } = {}) {
        await store.write({
            settings: this.settings.value,
            newEntry: this.newEntry.value,
            entries: this.entries.value,
            tasks: this.tasks.value,
            clients: this.clients.value,
            currentTask: this.currentTask.value,
            deleted: this.deleted.value,
            deletedTasks: this.deletedTasks.value
        });
        this._channel?.postMessage('persisted');
        // Two-way file sync (idle, coalesced) — merges external edits before writing
        if (fileSync) this.scheduleFileSync();
    }
});
