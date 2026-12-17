import extract from './utils/extract.js';
import { taskProjects, extractProjects } from './utils/projects.js';
import { scheduledDate, withSchedule } from './utils/schedule.js';

const COMPLETION_RE = /^x\s+(\d{4}-\d{2}-\d{2})\s+/;
// todo.txt priority: a single uppercase letter in parentheses at the start of an incomplete task
const PRIORITY_RE = /^\(([A-Z])\)\s+/;
// Optional creation date immediately following priority (or at line start if no priority)
const CREATION_DATE_RE = /^(\d{4}-\d{2}-\d{2})\s+/;

export function taskToLine(task) {
    const parts = [];
    // Priority and bare creation date only apply to incomplete tasks per the todo.txt spec.
    // For completed tasks, creationDate is preserved via the creationDate: metadata key below.
    if (!task.complete) {
        // TODO: add UI to set/clear priority (A–Z) on a task
        if (task.priority) parts.push(`(${task.priority})`);
        if (task.creationDate) {
            const d = task.creationDate instanceof Date ? task.creationDate : new Date(task.creationDate);
            parts.push(d.toISOString().slice(0, 10));
        }
    }
    if (task.exid) parts.push(`#${task.exid}`);
    if (task.description) parts.push(task.description);
    parts.push(...taskProjects(task).map(tag => `+${tag}`));
    if (task.context) parts.push(`@${task.context}`);
    if (task.client) parts.push(`client:${task.client}`);
    if (task.due) parts.push(`due:${task.due}`);
    // Scheduled start date (todo.txt threshold convention: hidden until this day)
    const scheduled = scheduledDate(task);
    if (scheduled) parts.push(`t:${scheduled}`);
    if (task.estimate) parts.push(`estimate:${task.estimate}`);
    // Append full-precision creation datetime for roundtrip fidelity
    if (task.creationDate) {
        const d = task.creationDate instanceof Date ? task.creationDate : new Date(task.creationDate);
        parts.push(`creationDate:${d.toISOString().slice(0, -1)}`);
    }
    // Add any additional metadata
    if (task.metadata && typeof task.metadata === 'object') {
        Object.entries(task.metadata).forEach(([key, value]) => {
            if (value && !(key === 't' && scheduled)) parts.push(`${key}:${value}`);
        });
    }
    const line = parts.join(' ');
    if (task.complete) {
        const date = task.completedDate || new Date().toISOString().slice(0, 10);
        return `x ${date} ${line}`;
    }
    return line;
}

export function lineToTask(line) {
    const trimmed = line.trim();
    if (!trimmed) return null;

    let complete = false;
    let completedDate = undefined;
    let priority = undefined;
    let creationDate = undefined;
    let remainder = trimmed;

    const completionMatch = trimmed.match(COMPLETION_RE);
    if (completionMatch) {
        complete = true;
        completedDate = completionMatch[1];
        remainder = trimmed.slice(completionMatch[0].length);
    }

    // Priority only applies to incomplete tasks per the todo.txt spec
    if (!complete) {
        const priorityMatch = remainder.match(PRIORITY_RE);
        if (priorityMatch) {
            priority = priorityMatch[1];
            remainder = remainder.slice(priorityMatch[0].length);
        }
    }

    // Creation date comes after priority (or at line start if no priority)
    const creationDateMatch = remainder.match(CREATION_DATE_RE);
    if (creationDateMatch) {
        creationDate = creationDateMatch[1];
        remainder = remainder.slice(creationDateMatch[0].length);
    }

    const { projects, rest } = extractProjects(remainder);
    const [exid, context, client, due, estimate, description] = extract(
        [/#(\w+)/, /@(\S+)/, /\bclient:(\w+)/, /\bdue:(\S+)/, /\bestimate:(\S+)/],
        rest
    );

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

    // If the full-precision datetime was stored as metadata, restore it as a Date object
    if (metadata.creationDate) {
        creationDate = new Date(metadata.creationDate);
        delete metadata.creationDate;
    }

    const task = withSchedule({
        exid: exid || undefined,
        description: cleanDescription.trim().replace(/\s+/g, ' '),
        projects,
        context: context || '',
        client: client || '',
        due: due || '',
        estimate: estimate || '',
        complete,
        completedDate,
        priority,
        creationDate,
        scheduled: '',
        // Only add metadata field if there are additional metadata entries
        ...(Object.keys(metadata).length > 0 ? { metadata } : {})
    });

    return task;
}

export function tasksToTodoTxt(tasks) {
    return tasks
        .filter(t => !t.complete && !t.deleted && !t.archived)
        .map(taskToLine)
        .join('\n');
}

export function tasksToDoneTxt(tasks) {
    return tasks
        .filter(t => t.complete && !t.deleted && !t.archived)
        .map(taskToLine)
        .join('\n');
}

export function parseTodoTxt(text) {
    if (!text) return [];
    return text
        .split('\n')
        .map(lineToTask)
        .filter(Boolean);
}
