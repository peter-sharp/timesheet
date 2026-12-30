// Scheduled start dates: todo.txt `t:YYYY-MM-DD` (threshold / "hide until") held as task.scheduled.
// A task scheduled after today stays off today's list; from its date on it carries over until complete.

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export const isIsoDate = (value) => ISO_DATE.test(String(value ?? ''));

// Local calendar day as YYYY-MM-DD (toISOString would give the UTC day)
export const dateKey = (date = new Date()) => {
    const d = date instanceof Date ? date : new Date(date);
    return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-');
};

// Schedule date of a task ('' when none). Tolerates t: still held in metadata.
export const scheduledDate = (task) => {
    const value = task?.scheduled || task?.metadata?.t || '';
    return isIsoDate(value) ? value : '';
};

export const isOpen = (task) => !!task && !task.complete && task.status !== 'complete' && !task.archived && !task.deleted;

export const isFutureScheduled = (task, today = dateKey()) => scheduledDate(task) > today;

// Open task whose start date has arrived (today or earlier)
export const isScheduledDue = (task, today = dateKey()) => {
    const date = scheduledDate(task);
    return !!date && date <= today && isOpen(task);
};

// Moves a valid `t` metadata value into task.scheduled
export const withSchedule = (task) => {
    if (!task?.metadata || !('t' in task.metadata) || !isIsoDate(task.metadata.t)) return task;
    const { t, ...metadata } = task.metadata;
    const { metadata: _, ...rest } = task;
    return { ...rest, scheduled: t, ...(Object.keys(metadata).length ? { metadata } : {}) };
};

// Upcoming tasks grouped by date, furthest first (runs down towards today): [{ date, tasks }]
export const groupByScheduled = (tasks) => Object.entries(
    tasks.reduce((groups, task) => {
        const date = scheduledDate(task);
        return date ? { ...groups, [date]: [...(groups[date] || []), task] } : groups;
    }, {})
).sort(([a], [b]) => b.localeCompare(a)).map(([date, tasks]) => ({ date, tasks }));

// Sets (or with '' clears) a task's scheduled date, dropping any legacy t: metadata
export const scheduleOn = (task, date = '') => {
    const { t, ...metadata } = task?.metadata || {};
    const { metadata: _, ...rest } = task;
    return { ...rest, scheduled: isIsoDate(date) ? date : '', ...(Object.keys(metadata).length ? { metadata } : {}) };
};

// Working on a task scheduled for later starts it today
export const startedToday = (task, today = dateKey()) =>
    isFutureScheduled(task, today) ? scheduleOn(task, today) : task;
