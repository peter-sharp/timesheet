// Task search shared by today's list (component) and past tasks (IndexedDB cursor).
import { taskProjects, parseProjectInput } from './projects.js';
import { scheduledDate } from './schedule.js';

const includes = (value, text) => String(value ?? '').toLowerCase().includes(text.toLowerCase());
const hasProjectLike = (task, text) => taskProjects(task).some(tag => includes(tag, text));

// Add form fields that narrow a search; each gets the trimmed field value
const FIELD_MATCHERS = {
    exid: (task, value) => includes(task.exid, value),
    project: (task, value) => parseProjectInput(value).every(tag => hasProjectLike(task, tag)),
    client: (task, value) => includes(task.client, value),
    estimate: (task, value) => parseFloat(task.estimate) === parseFloat(value),
    scheduled: (task, value) => scheduledDate(task) === value,
    due: (task, value) => task.due === value
};

export const SEARCH_FIELDS = Object.keys(FIELD_MATCHERS);

const matchesQuery = (task, query) =>
    [task.description, task.exid, task.context, task.client].some(value => includes(value, query)) ||
    hasProjectLike(task, query);

// Query matches any of the task's text; every filled-in field must match too
export const matchesTask = (task, query, fields = {}) =>
    matchesQuery(task, query) &&
    SEARCH_FIELDS.every(name => {
        const value = String(fields[name] ?? '').trim();
        return !value || FIELD_MATCHERS[name](task, value);
    });
