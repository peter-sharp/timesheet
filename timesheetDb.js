import { taskProjects, projectName } from "./utils/projects.js";
import { scheduledDate, isFutureScheduled, isOpen } from "./utils/schedule.js";
/**
 * TimesheetDB - A modular IndexedDB implementation for timesheet management
 * 
 * This module implements a modular database architecture where each module is responsible
 * for managing a specific part of the database. Modules are registered through the
 * TimesheetDB.modules array and provide both initialization and upgrade functionality.
 * 
 * Module Structure:
 * - Each module is a function that returns an object with init and upgrade methods
 * - The upgrade method handles database schema changes and data migration
 * - The init method provides database operations for that module
 * 
 * Example Usage:
 * ```javascript
 * // Initialize the database
 * const db = await TimesheetDB();
 * 
 * // Tasks module operations
 * const taskId = await db.addTask({ 
 *   client: 'Acme Corp',
 *   projects: ['Website_Redesign'],
 *   description: 'Update homepage layout'
 * });
 * const task = await db.getTask(taskId);
 * 
 * // Entries module operations
 * const entryId = await db.addEntry({
 *   task: taskId,
 *   start: new Date(),
 *   end: new Date(),
 *   description: 'Initial layout work'
 * });
 * 
 * // Preferences module operations
 * await db.addPreference({ key: 'theme', value: 'dark' });
 * const theme = await db.getPreference('theme');
 * ```
 * 
 * Creating a New Module:
 * ```javascript
 * TimesheetDB.modules.push(function myModule() {
 *   async function upgrade(db, version) {
 *     // Create objectStore and indexes
 *     if (!db.objectStoreNames.contains("myStore")) {
 *       const store = db.createObjectStore("myStore", { keyPath: "id" });
 *       store.createIndex("name", "name", { unique: false });
 *     }
 *   }
 *   
 *   function init(db) {
 *     async function addItem(item) {
 *       const transaction = db.transaction(["myStore"], "readwrite");
 *       const store = transaction.objectStore("myStore");
 *       return await awaitEvt(store.add(item), 'onsuccess', 'onerror');
 *     }
 * 
 *     return { addItem }
 *   }
 * 
 *   return { init, upgrade }
 * });
 * ```
 * 
 * @returns {Promise<Object>} A promise that resolves to an object containing all module operations
 */
export default async function TimesheetDB() {
    const dbName = "timesheet";
    const version = 11;
    const request = indexedDB.open(dbName, version);
    const modules = TimesheetDB.modules.map(fn => fn());
    request.onupgradeneeded = (event) => {
        const db = event.target.result;
        const transaction = event.target.transaction;

        modules.forEach(({upgrade}) => {
            upgrade(db, version, transaction, event.oldVersion);
        })
    };
    
    const db = await awaitEvt(request, 'onsuccess', 'onerror');
    return modules.reduce((acc, {init}) => ({...acc, ...init(db)}), {})    
}

/** Array to store registered database modules */
TimesheetDB.modules = [];

/**
 * Helper function to promisify IndexedDB events
 * @param {IDBRequest} x - The IndexedDB request object
 * @param {string} successEvt - Name of the success event
 * @param {string} failureEvt - Name of the failure event
 * @param {Function} cb - Success callback function
 * @param {Function} cbError - Error callback function
 * @returns {Promise} A promise that resolves with the event result or rejects with the error
 */
function awaitEvt(x, successEvt, failureEvt, cb = (ev) => ev.target ? ev.target.result : null, cbError = (ev) => ev.target ? ev.target.error : null) {
    return new Promise((resolve, reject) => {
        x[successEvt] = function(event) { resolve(cb(event))};
        x[failureEvt] = function(event) { reject(cbError(event))};
    });
}

/**
 * Helper function to create an async iterator for IndexedDB cursors
 * @param {IDBCursor} cursor - The IndexedDB cursor
 * @returns {Object} An async iterator object for cursor operations
 */
function awaitCursor(cursor) {
    let cur = cursor;
    let push = (x) => {} 
    cur.onsuccess = function step(ev) {
        cur = ev.target.result;
        if(cur) {
            push({done: false, value: cur.value});
        } else {
            push({done: true});
        } 
    }

    cur.onerror = function log(ev) {
        console.error(ev);
    }
    return {
        [Symbol.asyncIterator] () {
            return {
                next() {
                    return new Promise((resolve, reject) => {
                        push = resolve;
                        if(cur?.continue) cur.continue();
                    });
                },
                return() {
                    console.log("Closing");
                    return Promise.resolve({ done: true });
                },
            };
        },
    }
}

/**
 * Tasks Module - Manages task-related data in the database
 * 
 * This module handles the storage and retrieval of tasks, including:
 * - Task creation and updates
 * - Task retrieval by ID or as a list
 * - Database schema upgrades for tasks
 * - Migration of task data from localStorage (version 2)
 */
TimesheetDB.modules.push(function tasksDb() {
    /**
     * Handles database schema upgrades for the tasks module
     * @param {IDBDatabase} db - The database instance
     * @param {number} version - The new database version
     * @param {IDBTransaction} transaction - The upgrade transaction
     */
    async function upgrade(db, version, transaction) {
        // Create an objectStore to hold task information
        let taskStore;
        if (!db.objectStoreNames.contains("tasks")) {
            taskStore = db.createObjectStore("tasks", { autoIncrement: true });

            // Create indexes
            //TODO Fix bug that is preventing id from being unique
            // taskStore.createIndex("id", "id", { unique: true });
            taskStore.createIndex("exid", "exid", { unique: true });
            taskStore.createIndex("client", "client", { unique: false });
            taskStore.createIndex("projects", "projects", { unique: false, multiEntry: true });
            taskStore.createIndex("lastModified", "lastModified", { unique: false });
            taskStore.createIndex("deleted", "deleted", { unique: false });
        }
        if(!taskStore) taskStore = transaction.objectStore("tasks");
        const indexNames = Array.from(taskStore.indexNames)

        // if(!indexNames.includes("id")) taskStore.createIndex("id", "id", { unique: true });
        if(!indexNames.includes("exid")) taskStore.createIndex("exid", "exid", { unique: true });
        if(!indexNames.includes("client")) clientStore.createIndex("client", "client", { unique: false });
        // v11: legacy single-`project` index replaced by a multiEntry `projects` index
        if(indexNames.includes("project")) taskStore.deleteIndex("project");
        if(!indexNames.includes("projects")) taskStore.createIndex("projects", "projects", { unique: false, multiEntry: true });
        if(!indexNames.includes("lastModified")) taskStore.createIndex("lastModified", "lastModified", { unique: false });
        if(!indexNames.includes("deleted")) taskStore.createIndex("deleted", "deleted", { unique: false });

        if (version >= 2 && transaction) {
            

            let data = {};
            try {
                const local = JSON.parse(localStorage.getItem('timesheet')) || {};
                data = {...local}
            } catch (e) {
                console.error(e);
            }

            // Handle both old and new archive structures
            const archivedTasks = Array.isArray(data.archivedTasks) ? data.archivedTasks : 
                                (data.archive?.tasks || []);

            // Group tasks by exid to handle duplicates
            const tasksByExid = new Map();
            for (let {exid, id, ...task} of archivedTasks) {
                const taskExid = exid || Date.now();
                if (tasksByExid.has(taskExid)) {
                    // Merge duplicate tasks, keeping the most recent data
                    const existingTask = tasksByExid.get(taskExid);
                    tasksByExid.set(taskExid, {
                        ...existingTask,
                        ...task,
                        // Keep the most recent id
                        id: Math.max(existingTask.id, id || Date.now())
                    });
                } else {
                    tasksByExid.set(taskExid, {
                        exid: taskExid,
                        id: id || Date.now(),
                        ...task
                    });
                }
            }

            // Add merged tasks to the database
            for (const task of tasksByExid.values()) {
                try {
                    const request = objectStore.add(task);
                    await awaitEvt(request, 'onsuccess', 'onerror');
                } catch (e) {
                    if (e.name === 'ConstraintError') {
                        // If we still get a constraint error, try to update instead
                        const request = objectStore.put(task);
                        await awaitEvt(request, 'onsuccess', 'onerror');
                    } else {
                        throw e;
                    }
                }
            }
        }
    }
    
    /**
     * Initializes the tasks module with database operations
     * @param {IDBDatabase} db - The database instance
     * @returns {Object} Object containing task-related database operations
     */
    function init(db) {
        async function addTask({exid, id, ...data}) {
            const transaction = db.transaction(["tasks"], "readwrite");
            const objectStore = transaction.objectStore("tasks");
            const request = objectStore.add({
                exid: exid || Date.now(),
                id: id || Date.now(),
                deleted: false,
                lastModified: new Date(),
                ...data  // Spread data last to allow overriding defaults like lastModified for testing
            });
            const taskId = await awaitEvt(request, 'onsuccess', 'onerror');
            return taskId;
        }

        async function updateTask(task, options = {}) {
            const transaction = db.transaction(["tasks"], "readwrite");
            const objectStore = transaction.objectStore("tasks");
            // Look up the auto-increment key via the exid index
            const index = objectStore.index("exid");
            const keyRequest = index.getKey(task.exid);
            const key = await awaitEvt(keyRequest, 'onsuccess', 'onerror');

            let lastModified;
            if (options.preserveTimestamp) {
                // Read the current DB record to get the real stored timestamp.
                // Never trust the in-memory value: handleNewEntry and similar code
                // create task stubs with lastModified: new Date() for tasks that
                // already exist in the DB with an older date.
                const currentRequest = index.get(task.exid);
                const currentTask = await awaitEvt(currentRequest, 'onsuccess', 'onerror');
                lastModified = currentTask?.lastModified || task.lastModified;
            } else {
                lastModified = new Date();
            }

            const request = objectStore.put({
                ...task,
                lastModified
            }, key);
            const taskId = await awaitEvt(request, 'onsuccess', 'onerror');
            return taskId;
        }

        async function getTask(id) {
            const transaction = db.transaction(["tasks"], "readonly");
            const objectStore = transaction.objectStore("tasks");
            const request = objectStore.get(id);
            const task = await awaitEvt(request, 'onsuccess', 'onerror');
            return task;
        }

        // Returns only non-deleted tasks
        async function* getTasks() {
            const transaction = db.transaction(["tasks"], "readonly");
            const objectStore = transaction.objectStore("tasks");
            for await (const task of awaitCursor(objectStore.openCursor())) {
                if (!task.deleted) {
                    yield task;
                }
            }
        }

        // Archive a task - hides from today's view but keeps in DB for autocomplete
        async function archiveTask(exid) {
            const transaction = db.transaction(["tasks"], "readwrite");
            const objectStore = transaction.objectStore("tasks");
            const index = objectStore.index("exid");
            const keyRequest = index.getKey(exid);
            const key = await awaitEvt(keyRequest, 'onsuccess', 'onerror');
            const request = index.get(exid);
            const task = await awaitEvt(request, 'onsuccess', 'onerror');
            if (task && key !== undefined) {
                const updateRequest = objectStore.put({
                    ...task,
                    archived: true,
                    lastModified: new Date()
                }, key);
                await awaitEvt(updateRequest, 'onsuccess', 'onerror');
            }
            return task;
        }

        // Unarchive a task - makes it visible in today's view again
        async function unarchiveTask(exid) {
            const transaction = db.transaction(["tasks"], "readwrite");
            const objectStore = transaction.objectStore("tasks");
            const index = objectStore.index("exid");
            const keyRequest = index.getKey(exid);
            const key = await awaitEvt(keyRequest, 'onsuccess', 'onerror');
            const request = index.get(exid);
            const task = await awaitEvt(request, 'onsuccess', 'onerror');
            if (task && key !== undefined) {
                const updateRequest = objectStore.put({
                    ...task,
                    archived: false,
                    lastModified: new Date()
                }, key);
                await awaitEvt(updateRequest, 'onsuccess', 'onerror');
            }
            return task;
        }

        // Soft delete - sets deleted: true instead of removing
        async function deleteTask(exid) {
            const transaction = db.transaction(["tasks"], "readwrite");
            const objectStore = transaction.objectStore("tasks");
            const index = objectStore.index("exid");
            // Get both the value and the auto-increment key
            const keyRequest = index.getKey(exid);
            const key = await awaitEvt(keyRequest, 'onsuccess', 'onerror');
            const request = index.get(exid);
            const task = await awaitEvt(request, 'onsuccess', 'onerror');
            if (task && key !== undefined) {
                const updateRequest = objectStore.put({
                    ...task,
                    deleted: true,
                    lastModified: new Date()
                }, key);
                await awaitEvt(updateRequest, 'onsuccess', 'onerror');
            }
            return task;
        }

        // Returns only deleted tasks (for restore functionality)
        async function* getDeletedTasks() {
            const transaction = db.transaction(["tasks"], "readonly");
            const objectStore = transaction.objectStore("tasks");
            for await (const task of awaitCursor(objectStore.openCursor())) {
                if (task.deleted) {
                    yield task;
                }
            }
        }

        // Restore a soft-deleted task
        async function restoreTask(exid) {
            const transaction = db.transaction(["tasks"], "readwrite");
            const objectStore = transaction.objectStore("tasks");
            const index = objectStore.index("exid");
            const keyRequest = index.getKey(exid);
            const key = await awaitEvt(keyRequest, 'onsuccess', 'onerror');
            const request = index.get(exid);
            const task = await awaitEvt(request, 'onsuccess', 'onerror');
            if (task && key !== undefined) {
                const updateRequest = objectStore.put({
                    ...task,
                    deleted: false,
                    lastModified: new Date()
                }, key);
                await awaitEvt(updateRequest, 'onsuccess', 'onerror');
            }
            return task;
        }

        // Permanently delete a task (for cleanup)
        async function permanentlyDeleteTask(exid) {
            const transaction = db.transaction(["tasks"], "readwrite");
            const objectStore = transaction.objectStore("tasks");
            const index = objectStore.index("exid");
            const request = index.getKey(exid);
            const key = await awaitEvt(request, 'onsuccess', 'onerror');
            if (key !== undefined) {
                const deleteRequest = objectStore.delete(key);
                await awaitEvt(deleteRequest, 'onsuccess', 'onerror');
            }
            return key;
        }

        // Returns only non-deleted tasks modified today
        async function* getTasksModifiedToday() {
            const transaction = db.transaction(["tasks"], "readonly");
            const objectStore = transaction.objectStore("tasks");
            const today = new Date();
            today.setHours(0, 0, 0, 0);
            const tomorrow = new Date(today);
            tomorrow.setDate(tomorrow.getDate() + 1);

            for await (const task of awaitCursor(objectStore.openCursor())) {
                // Tasks scheduled after today stay off today's list even when edited today
                if (!task.deleted && !task.archived && !isFutureScheduled(task) &&
                    task.lastModified &&
                    task.lastModified >= today &&
                    task.lastModified < tomorrow) {
                    yield task;
                }
            }
        }

        // Returns all non-deleted tasks as array
        async function getAllTasks() {
            const tasks = [];
            for await (const task of getTasks()) {
                tasks.push(task);
            }
            return tasks;
        }

        // Returns up to `limit` most-recently-modified non-deleted tasks, excluding tasks modified today
        async function getRecentTasks(limit = 500) {
            const transaction = db.transaction(["tasks"], "readonly");
            const objectStore = transaction.objectStore("tasks");
            const index = objectStore.index("lastModified");
            const tasks = [];

            // Calculate today's date range
            const today = new Date();
            today.setHours(0, 0, 0, 0);
            const tomorrow = new Date(today);
            tomorrow.setDate(tomorrow.getDate() + 1);

            // Walk the index in reverse (newest first)
            for await (const task of awaitCursor(index.openCursor(null, "prev"))) {
                // Skip deleted tasks
                if (task.deleted) continue;

                // Skip tasks modified today
                if (task.lastModified &&
                    task.lastModified >= today &&
                    task.lastModified < tomorrow) {
                    continue;
                }

                tasks.push(task);
                if (tasks.length >= limit) break;
            }
            return tasks;
        }

        // Returns only non-deleted tasks modified today as array
        async function getTodaysTasks() {
            const tasks = [];
            for await (const task of getTasksModifiedToday()) {
                tasks.push(task);
            }
            return tasks;
        }

        // Returns all tasks (non-deleted first by lastModified desc, then deleted last)
        async function getAllTasksIncludingDeleted(limit = 500) {
            const transaction = db.transaction(["tasks"], "readonly");
            const objectStore = transaction.objectStore("tasks");
            const index = objectStore.index("lastModified");
            const nonDeletedTasks = [];
            const deletedTasks = [];

            // Walk the index in reverse (newest first)
            for await (const task of awaitCursor(index.openCursor(null, "prev"))) {
                if (task.deleted) {
                    deletedTasks.push(task);
                } else {
                    nonDeletedTasks.push(task);
                }
                if (nonDeletedTasks.length + deletedTasks.length >= limit) break;
            }

            // Return non-deleted tasks first, then deleted tasks
            return [...nonDeletedTasks, ...deletedTasks];
        }

        // Given a list of entry-task exids, batch-fetch the corresponding tasks
        async function getTasksByExids(exids) {
            if (!exids || exids.length === 0) return [];
            const transaction = db.transaction(["tasks"], "readonly");
            const objectStore = transaction.objectStore("tasks");
            const index = objectStore.index("exid");
            const tasks = [];
            for (const exid of exids) {
                const request = index.get(exid);
                const task = await awaitEvt(request, 'onsuccess', 'onerror');
                if (task && !task.deleted) {
                    tasks.push(task);
                }
            }
            return tasks;
        }

        // Returns non-deleted tasks whose lastModified falls within [startDate, endDate]
        async function getTasksModifiedInRange(startDate, endDate) {
            const transaction = db.transaction(["tasks"], "readonly");
            const objectStore = transaction.objectStore("tasks");
            const index = objectStore.index("lastModified");
            const range = IDBKeyRange.bound(new Date(startDate), new Date(endDate));
            const tasks = [];
            for await (const task of awaitCursor(index.openCursor(range))) {
                if (!task.deleted) tasks.push(task);
            }
            return tasks;
        }

        // Open (not complete/archived/deleted) tasks with a scheduled start date (t:YYYY-MM-DD)
        async function getScheduledTasks() {
            const transaction = db.transaction(["tasks"], "readonly");
            const objectStore = transaction.objectStore("tasks");
            const tasks = [];
            for await (const task of awaitCursor(objectStore.openCursor())) {
                if (isOpen(task) && scheduledDate(task)) tasks.push(task);
            }
            return tasks;
        }

        const isExidOnly = task => !taskProjects(task).length && !['description', 'context', 'client']
            .some(field => String(task[field] ?? '').trim());

        // Search tasks NOT in today's list (archived/historical) matching a query string
        async function searchArchivedTasks(query, limit = 20) {
            if (!query) return [];
            const q = query.toLowerCase();
            const today = new Date();
            today.setHours(0, 0, 0, 0);
            const tomorrow = new Date(today);
            tomorrow.setDate(tomorrow.getDate() + 1);
            const tasks = [];
            const transaction = db.transaction(["tasks"], "readonly");
            const objectStore = transaction.objectStore("tasks");
            for await (const task of awaitCursor(objectStore.openCursor())) {
                if (task.deleted) continue;
                // Archived tasks are searchable even if archived today, unless exid-only (usually accidental)
                if (task.archived) {
                    if (isExidOnly(task)) continue;
                } else if (task.lastModified && task.lastModified >= today && task.lastModified < tomorrow) continue;
                const matches =
                    task.description?.toLowerCase().includes(q) ||
                    String(task.exid)?.toLowerCase().includes(q) ||
                    taskProjects(task).some(p => p.toLowerCase().includes(q)) ||
                    task.context?.toLowerCase().includes(q) ||
                    task.client?.toLowerCase().includes(q);
                if (matches) {
                    tasks.push(task);
                    if (tasks.length >= limit) break;
                }
            }
            return tasks;
        }

        return {
            addTask,
            updateTask,
            getTask,
            getTasks,
            archiveTask,
            unarchiveTask,
            deleteTask,
            getDeletedTasks,
            restoreTask,
            permanentlyDeleteTask,
            getTasksModifiedToday,
            getAllTasks,
            getRecentTasks,
            getTodaysTasks,
            getAllTasksIncludingDeleted,
            getTasksByExids,
            getTasksModifiedInRange,
            getScheduledTasks,
            searchArchivedTasks
        }
    }

    return {
        init,
        upgrade
    }
});

/**
 * Entries Module - Manages time entries in the database
 * 
 * This module handles the storage and retrieval of time entries, including:
 * - Entry creation and updates
 * - Entry retrieval by ID or as a list
 * - Database schema upgrades for entries
 * - Migration of entry data from localStorage (version 3)
 */
TimesheetDB.modules.push(function entriesDb() {
    /**
     * Handles database schema upgrades for the entries module
     * @param {IDBDatabase} db - The database instance
     * @param {number} version - The new database version
     * @param {IDBTransaction} transaction - The upgrade transaction
     */
    async function upgrade(db, version, transaction) {
        // Create an objectStore to hold entry information
        let entryStore
        if (!db.objectStoreNames.contains("entries")) {
            entryStore = db.createObjectStore("entries", { autoIncrement: true });

            // Create indexes
            entryStore.createIndex("id", "id", { unique: true });
            entryStore.createIndex("task", "task", { unique: false });
            entryStore.createIndex("start", "start", { unique: false });
            entryStore.createIndex("lastModified", "lastModified", { unique: false });
            entryStore.createIndex("deleted", "deleted", { unique: false });
        }
         if(!entryStore) entryStore = transaction.objectStore("entries");
        const indexNames = Array.from(entryStore.indexNames)

        if(!indexNames.includes("id")) entryStore.createIndex("id", "id", { unique: true });
        if(!indexNames.includes("task")) entryStore.createIndex("task", "task", { unique: false });
        if(!indexNames.includes("start")) entryStore.createIndex("start", "start", { unique: false });
        if(!indexNames.includes("lastModified")) entryStore.createIndex("lastModified", "lastModified", { unique: false });
        if(!indexNames.includes("deleted")) entryStore.createIndex("deleted", "deleted", { unique: false });


        if (version >= 3 && transaction) {
            const objectStore = transaction.objectStore("entries");

            let data = {};
            try {
                const local = JSON.parse(localStorage.getItem('timesheet')) || {};
                data = {...local}
            } catch (e) {
                console.error(e);
            }

            // Handle both old and new archive structures
            const archivedEntries = Array.isArray(data.archive) ? data.archive : 
                                  (data.archive?.entries || []);

            for (let entry of archivedEntries) {
                const request = objectStore.add({
                    ...entry,
                    start: new Date(entry.start),
                    end: new Date(entry.end)
                });
                await awaitEvt(request, 'onsuccess', 'onerror');
            }
        }
    }
    
    /**
     * Initializes the entries module with database operations
     * @param {IDBDatabase} db - The database instance
     * @returns {Object} Object containing entry-related database operations
     */
    function init(db) {
        async function addEntry(entry) {
            const transaction = db.transaction(["entries"], "readwrite");
            const objectStore = transaction.objectStore("entries");
            const request = objectStore.add({
                ...entry,
                id: entry.id || Date.now(),
                start: new Date(entry.start),
                end: new Date(entry.end),
                deleted: false,
                // Allow overriding lastModified for testing, otherwise use now
                lastModified: entry.lastModified || new Date()
            });
            const entryId = await awaitEvt(request, 'onsuccess', 'onerror');
            return entryId;
        }

        async function updateEntry(entry, options = {}) {
            const transaction = db.transaction(["entries"], "readwrite");
            const objectStore = transaction.objectStore("entries");
            // Look up the auto-increment key via the id index
            const index = objectStore.index("id");
            const keyRequest = index.getKey(entry.id);
            const key = await awaitEvt(keyRequest, 'onsuccess', 'onerror');

            let lastModified;
            if (options.preserveTimestamp) {
                // Read the current DB record to get the real stored timestamp,
                // not the potentially stale in-memory value.
                const currentRequest = index.get(entry.id);
                const currentEntry = await awaitEvt(currentRequest, 'onsuccess', 'onerror');
                lastModified = currentEntry?.lastModified || entry.lastModified;
            } else {
                lastModified = new Date();
            }

            const request = objectStore.put({
                ...entry,
                start: new Date(entry.start),
                end: new Date(entry.end),
                lastModified
            }, key);
            const entryId = await awaitEvt(request, 'onsuccess', 'onerror');
            return entryId;
        }

        async function getEntry(id) {
            const transaction = db.transaction(["entries"], "readonly");
            const objectStore = transaction.objectStore("entries");
            const request = objectStore.get(id);
            const entry = await awaitEvt(request, 'onsuccess', 'onerror');
            return entry;
        }

        // Returns only non-deleted entries
        async function* getEntries() {
            const transaction = db.transaction(["entries"], "readonly");
            const objectStore = transaction.objectStore("entries");
            for await (const entry of awaitCursor(objectStore.openCursor())) {
                if (!entry.deleted) {
                    yield entry;
                }
            }
        }

        // Soft delete - sets deleted: true instead of removing
        async function deleteEntry(id) {
            const transaction = db.transaction(["entries"], "readwrite");
            const objectStore = transaction.objectStore("entries");
            const index = objectStore.index("id");
            // Get both the value and the auto-increment key
            const keyRequest = index.getKey(id);
            const key = await awaitEvt(keyRequest, 'onsuccess', 'onerror');
            const request = index.get(id);
            const entry = await awaitEvt(request, 'onsuccess', 'onerror');
            if (entry && key !== undefined) {
                const updateRequest = objectStore.put({
                    ...entry,
                    deleted: true,
                    lastModified: new Date()
                }, key);
                await awaitEvt(updateRequest, 'onsuccess', 'onerror');
            }
            return entry;
        }

        // Returns only deleted entries (for restore functionality)
        async function* getDeletedEntries() {
            const transaction = db.transaction(["entries"], "readonly");
            const objectStore = transaction.objectStore("entries");
            for await (const entry of awaitCursor(objectStore.openCursor())) {
                if (entry.deleted) {
                    yield entry;
                }
            }
        }

        // Restore a soft-deleted entry
        async function restoreEntry(id) {
            const transaction = db.transaction(["entries"], "readwrite");
            const objectStore = transaction.objectStore("entries");
            const index = objectStore.index("id");
            const keyRequest = index.getKey(id);
            const key = await awaitEvt(keyRequest, 'onsuccess', 'onerror');
            const request = index.get(id);
            const entry = await awaitEvt(request, 'onsuccess', 'onerror');
            if (entry && key !== undefined) {
                const updateRequest = objectStore.put({
                    ...entry,
                    deleted: false,
                    lastModified: new Date()
                }, key);
                await awaitEvt(updateRequest, 'onsuccess', 'onerror');
            }
            return entry;
        }

        // Permanently delete an entry (for cleanup)
        async function permanentlyDeleteEntry(id) {
            const transaction = db.transaction(["entries"], "readwrite");
            const objectStore = transaction.objectStore("entries");
            const index = objectStore.index("id");
            const request = index.getKey(id);
            const key = await awaitEvt(request, 'onsuccess', 'onerror');
            if (key !== undefined) {
                const deleteRequest = objectStore.delete(key);
                await awaitEvt(deleteRequest, 'onsuccess', 'onerror');
            }
            return key;
        }

        // Returns only non-deleted entries modified today
        async function* getEntriesModifiedToday() {
            const transaction = db.transaction(["entries"], "readonly");
            const objectStore = transaction.objectStore("entries");
            const today = new Date();
            today.setHours(0, 0, 0, 0);
            const tomorrow = new Date(today);
            tomorrow.setDate(tomorrow.getDate() + 1);

            for await (const entry of awaitCursor(objectStore.openCursor())) {
                if (!entry.deleted &&
                    entry.lastModified &&
                    entry.lastModified >= today &&
                    entry.lastModified < tomorrow) {
                    yield entry;
                }
            }
        }

        // Returns all non-deleted entries as array
        async function getAllEntries() {
            const entries = [];
            for await (const entry of getEntries()) {
                entries.push(entry);
            }
            return entries;
        }

        // Returns non-deleted entries whose start falls within a specific calendar day
        async function getEntriesByDay(date) {
            const dayStart = new Date(date);
            dayStart.setHours(0, 0, 0, 0);
            const dayEnd = new Date(date);
            dayEnd.setHours(23, 59, 59, 999);
            const transaction = db.transaction(["entries"], "readonly");
            const objectStore = transaction.objectStore("entries");
            const index = objectStore.index("start");
            const range = IDBKeyRange.bound(dayStart, dayEnd);
            const entries = [];
            for await (const entry of awaitCursor(index.openCursor(range))) {
                if (!entry.deleted) {
                    entries.push(entry);
                }
            }
            return entries;
        }

        // Returns non-deleted entries whose start falls within [startDate, endDate]
        async function getEntriesByDateRange(startDate, endDate) {
            const transaction = db.transaction(["entries"], "readonly");
            const objectStore = transaction.objectStore("entries");
            const index = objectStore.index("start");
            const range = IDBKeyRange.bound(startDate, endDate);
            const entries = [];
            for await (const entry of awaitCursor(index.openCursor(range))) {
                if (!entry.deleted) {
                    entries.push(entry);
                }
            }
            return entries;
        }

        // Returns non-deleted entries (any date) belonging to any of the given task exids
        async function getEntriesByTasks(exids) {
            const entries = [];
            for (const exid of new Set(exids)) {
                // One transaction per exid: a transaction can auto-commit between awaited cursors
                const index = db.transaction(["entries"], "readonly").objectStore("entries").index("task");
                for await (const entry of awaitCursor(index.openCursor(IDBKeyRange.only(exid)))) {
                    if (!entry.deleted) entries.push(entry);
                }
            }
            return entries;
        }

        // Find the date of the previous day with entries, searching backwards from beforeDate.
        // Skips empty days. Returns null if no entries found within maxDaysBack days.
        async function getPreviousDayWithEntries(beforeDate, maxDaysBack = 365) {
            const endBound = new Date(beforeDate);
            endBound.setHours(0, 0, 0, 0); // Start of beforeDate (exclusive upper bound)
            const transaction = db.transaction(["entries"], "readonly");
            const objectStore = transaction.objectStore("entries");
            const index = objectStore.index("start");
            const range = IDBKeyRange.upperBound(endBound, true); // exclusive
            // Walk backwards (prev) to find the most recent entry before this date
            for await (const entry of awaitCursor(index.openCursor(range, "prev"))) {
                if (!entry.deleted && entry.start) {
                    const entryDate = new Date(entry.start);
                    entryDate.setHours(0, 0, 0, 0);
                    // Check it's within maxDaysBack
                    const daysDiff = (endBound.getTime() - entryDate.getTime()) / (1000 * 60 * 60 * 24);
                    if (daysDiff <= maxDaysBack) {
                        return entryDate;
                    }
                    return null; // Too far back
                }
            }
            return null; // No entries found
        }

        return {
            addEntry,
            updateEntry,
            getEntry,
            getEntries,
            deleteEntry,
            getDeletedEntries,
            restoreEntry,
            permanentlyDeleteEntry,
            getEntriesModifiedToday,
            getAllEntries,
            getEntriesByDay,
            getEntriesByDateRange,
            getEntriesByTasks,
            getPreviousDayWithEntries
        }
    }

    return {
        init,
        upgrade
    }
});

/**
 * File Handles Module - Stores FileSystemFileHandle objects for todo.txt sync
 */
TimesheetDB.modules.push(function fileHandlesDb() {
    async function upgrade(db, version, transaction) {
        if (!db.objectStoreNames.contains("fileHandles")) {
            db.createObjectStore("fileHandles", { keyPath: "key" });
        }
    }

    function init(db) {
        async function putFileHandle(key, handle, fileName) {
            const transaction = db.transaction(["fileHandles"], "readwrite");
            const store = transaction.objectStore("fileHandles");
            const request = store.put({ key, handle, fileName, linkedAt: new Date() });
            return await awaitEvt(request, 'onsuccess', 'onerror');
        }

        async function getFileHandle(key) {
            const transaction = db.transaction(["fileHandles"], "readonly");
            const store = transaction.objectStore("fileHandles");
            const request = store.get(key);
            return await awaitEvt(request, 'onsuccess', 'onerror');
        }

        async function deleteFileHandle(key) {
            const transaction = db.transaction(["fileHandles"], "readwrite");
            const store = transaction.objectStore("fileHandles");
            const request = store.delete(key);
            return await awaitEvt(request, 'onsuccess', 'onerror');
        }

        // Store the file content as last synced, used as the base for three-way merges
        async function setFileSyncBase(key, base) {
            const transaction = db.transaction(["fileHandles"], "readwrite");
            const store = transaction.objectStore("fileHandles");
            const record = await awaitEvt(store.get(key), 'onsuccess', 'onerror');
            if (!record) return;
            return await awaitEvt(store.put({ ...record, base }), 'onsuccess', 'onerror');
        }

        return { putFileHandle, getFileHandle, deleteFileHandle, setFileSyncBase };
    }

    return { init, upgrade };
});

/**
 * v11 migration: projects become explicit project-tasks owning their tag (`metadata.project = tag`).
 * - Legacy `project` strings become `projects` arrays.
 * - Implicit project-tasks (exid matches some task's +tag) get `project:<exid>`.
 * - Each project from the old `projects` store ({ tag, due, parent, created }) becomes, or marks,
 *   its project-task (stored due/parent fill blanks); the store is then deleted.
 * Runs inside the versionchange transaction (callbacks only, no foreign awaits).
 * @param {IDBDatabase} db
 * @param {IDBTransaction} transaction
 * @returns {Promise<void>} resolves when every write has been queued and the reads finished
 */
export function migrateProjectsToTasks(db, transaction) {
    return new Promise((resolve, reject) => {
        const taskStore = transaction.objectStore("tasks");
        const withStored = (stored) => {
            const all = taskStore.getAll();
            all.onerror = () => reject(all.error);
            all.onsuccess = () => {
                const storedByTag = Object.fromEntries(stored.filter(p => p?.tag).map(p => [String(p.tag), p]));
                const tags = new Set([...all.result.flatMap(taskProjects), ...Object.keys(storedByTag)]);
                const seen = new Set();
                const cursorReq = taskStore.openCursor();
                cursorReq.onerror = () => reject(cursorReq.error);
                cursorReq.onsuccess = () => {
                    const cursor = cursorReq.result;
                    if (!cursor) {
                        // Stored projects with no task yet get a new project-task
                        for (const [tag, project] of Object.entries(storedByTag)) {
                            if (seen.has(tag)) continue;
                            const created = project.created ? new Date(project.created) : new Date();
                            taskStore.add({
                                exid: tag,
                                id: created.getTime(),
                                description: projectName(tag),
                                projects: project.parent && project.parent !== tag ? [project.parent] : [],
                                due: project.due || '',
                                creationDate: created,
                                lastModified: created,
                                deleted: false,
                                metadata: { project: tag }
                            });
                        }
                        if (db.objectStoreNames.contains("projects")) db.deleteObjectStore("projects");
                        resolve();
                        return;
                    }
                    const task = { ...cursor.value };
                    const exid = String(task.exid ?? '');
                    seen.add(exid);
                    let changed = false;
                    if (!Array.isArray(task.projects)) {
                        task.projects = taskProjects(task);
                        changed = true;
                    }
                    if ('project' in task) {
                        delete task.project;
                        changed = true;
                    }
                    if (tags.has(exid) && !task.metadata?.project) {
                        const project = storedByTag[exid];
                        task.metadata = { ...task.metadata, project: exid };
                        if (project?.due && !task.due) task.due = project.due;
                        if (project?.parent && project.parent !== exid && !task.projects.length) task.projects = [project.parent];
                        changed = true;
                    }
                    if (changed) cursor.update(task);
                    cursor.continue();
                };
            };
        };
        if (!db.objectStoreNames.contains("projects")) return withStored([]);
        const storedReq = transaction.objectStore("projects").getAll();
        storedReq.onerror = () => reject(storedReq.error);
        storedReq.onsuccess = () => withStored(storedReq.result || []);
    });
}

/** Projects Module - runs the v11 migration (the old `projects` store is folded into project-tasks). */
TimesheetDB.modules.push(function projectsDb() {
    async function upgrade(db, version, transaction, oldVersion = 0) {
        if (oldVersion > 0 && oldVersion < 11 && transaction) {
            await migrateProjectsToTasks(db, transaction).catch(e => console.error('v11 project migration failed:', e));
        }
    }

    function init() {
        return {};
    }

    return { init, upgrade };
});
