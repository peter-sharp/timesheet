// Project drill-down (#project/<tag>): totals (uncategorized split out), project-task link and timer,
// uncategorized entries (movable to member tasks), sub-projects and member tasks.
import { ContextRequestEvent } from '../utils/Context.js';
import { effect } from '../utils/Signal.js';
import emitEvent from '../utils/emitEvent.js';
import round1dp from '../utils/round1dp.js';
import { findProject, projectName, taskProjects } from '../utils/projects.js';
import '../tasks/task-status.js';
import { projectCard, formatDue } from './projects-page.js';

const ROUTE = '#project/';

const template = document.createElement('template');
template.innerHTML = /*html*/`
<div class="stack project-detail">
    <a href="#projects">&larr; Projects</a>
    <p data-missing hidden>Project not found.</p>
    <div class="stack" data-found hidden>
        <h3 class="h4 margin-0" data-name></h3>
        <form class="row project-detail__edit" data-edit>
            <div class="input-group">
                <label for="projectDetailName">Name</label>
                <input id="projectDetailName" name="name" type="text" required autocomplete="off">
            </div>
            <div class="input-group">
                <label for="projectDetailDue">Due</label>
                <input id="projectDetailDue" name="due" type="date">
            </div>
            <button type="submit">Save</button>
            <button name="deleteProject" type="button">Delete project</button>
        </form>
        <p class="project-detail__error margin-0" data-error role="alert" hidden></p>
        <dl class="stats-goals">
            <div><dt>Progress</dt><dd data-stat="progress"></dd></div>
            <div><dt>Time spent</dt><dd data-stat="hours"></dd></div>
            <div><dt>Estimate</dt><dd data-stat="estimate"></dd></div>
        </dl>
        <p class="row" data-dedicated hidden><a>Edit project task</a></p>
        <p class="row project-detail__timer" data-timer hidden>
            <button name="start" type="button">&#x25B6; Start project timer</button>
            <button name="stop" type="button" class="pulseOpacity" hidden>&#x25A0; Stop project timer</button>
        </p>
        <section class="stack" data-uncategorized hidden>
            <h4 class="h5">Uncategorized time</h4>
            <p class="opacity50 margin-0">Logged on the project itself. Move each entry to one of its tasks.</p>
            <ul class="unstyled-list stack project-detail__entries"></ul>
        </section>
        <section class="stack" data-children hidden>
            <h4 class="h5">Sub-projects</h4>
            <ol class="unstyled-list stack"></ol>
        </section>
        <section class="stack" data-tasks>
            <h4 class="h5">Tasks</h4>
            <form class="row project-detail__add" data-add-task>
                <input name="description" type="text" aria-label="Add or link a task" placeholder="Add a task or find one to link…"
                    list="projectDetailLinkable" required autocomplete="off">
                <datalist id="projectDetailLinkable"></datalist>
                <button type="submit">Add</button>
            </form>
            <ul class="unstyled-list stack project-detail__tasks"></ul>
        </section>
    </div>
</div>`;

const tagFromHash = (hash) => hash.startsWith(ROUTE) ? decodeURIComponent(hash.slice(ROUTE.length)) : '';
const isComplete = (task) => !!task.complete || task.status === 'complete';
const hoursBetween = (entry) => (new Date(entry.end) - new Date(entry.start)) / 3600000;
const pad = (n) => String(n).padStart(2, '0');
const hhmm = (date) => `${pad(date.getHours())}:${pad(date.getMinutes())}`;
const entryLabel = (entry) => {
    const start = new Date(entry.start);
    const day = start.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
    const note = entry.annotation ? ` · ${entry.annotation}` : '';
    return `${day} ${hhmm(start)}–${hhmm(new Date(entry.end))} · ${round1dp(hoursBetween(entry))}h${note}`;
};

customElements.define('project-detail', class extends HTMLElement {
    #projects;
    #tasks;
    #newEntry;
    #entries;
    #projectEntries;
    #projectError;
    #linkableTasks;
    #renderedTag = null;
    #pendingTag = '';
    #unsubscribeSignals;
    #unsubscribeEntries;
    #unsubscribeState;

    connectedCallback() {
        if (!this.firstElementChild) this.append(template.content.cloneNode(true));

        this.dispatchEvent(new ContextRequestEvent('state', (state, unsubscribe) => {
            this.#projects = state.projects;
            this.#tasks = state.tasks;
            this.#newEntry = state.newEntry;
            this.#entries = state.entries;
            this.#projectEntries = state.projectEntries;
            this.#projectError = state.projectError;
            this.#linkableTasks = state.linkableTasks;
            this.#unsubscribeState = unsubscribe;
            this.#unsubscribeSignals?.();
            const unsubscribeRender = effect(() => this.#render(),
                ...[this.#projects, this.#tasks, this.#newEntry, this.#projectEntries,
                    this.#projectError, this.#linkableTasks].filter(Boolean));
            // Task edits (status, adds) change project totals: reload them while this page is open
            const unsubscribeTasks = effect(() => {
                if (tagFromHash(window.location.hash)) emitEvent(this, 'loadProjects');
            }, ...[this.#tasks].filter(Boolean));
            this.#unsubscribeSignals = () => { unsubscribeRender(); unsubscribeTasks(); };
            // Logged time changes totals and the uncategorized list: reload them while this page is open
            this.#unsubscribeEntries?.();
            if (this.#entries) {
                const reload = () => { if (tagFromHash(window.location.hash)) this.#load(); };
                this.#entries.addEventListener('change', reload);
                this.#unsubscribeEntries = () => this.#entries.removeEventListener('change', reload);
            }
        }, true));

        this.querySelector('[data-timer]').addEventListener('click', (ev) => {
            const btn = ev.target.closest('button[name]');
            const tag = tagFromHash(window.location.hash);
            const exid = findProject(this.#projects?.value || [], tag)?.task?.exid;
            if (btn && exid != null) emitEvent(this, `${btn.name}Task`, { exid: String(exid) });
        });
        const editForm = this.querySelector('form[data-edit]');
        editForm.addEventListener('submit', (ev) => {
            ev.preventDefault();
            const tag = tagFromHash(window.location.hash);
            const { name, due } = editForm.elements;
            // Only send what changed: an untouched due may be a derived default
            const changes = {
                ...(name.value.trim() !== name.defaultValue ? { name: name.value.trim() } : {}),
                ...(due.value !== due.defaultValue ? { due: due.value } : {})
            };
            if (!tag || !Object.keys(changes).length) return;
            if ('name' in changes) this.#pendingTag = changes.name.replace(/^\+/, '').replace(/\s+/g, '_');
            emitEvent(this, 'updateProject', { tag, ...changes });
        });
        editForm.querySelector('button[name="deleteProject"]').addEventListener('click', () => {
            const tag = tagFromHash(window.location.hash);
            if (!tag) return;
            const msg = `Delete project "${projectName(tag)}"? Its tasks are kept without the project tag; sub-projects move to the top level.`;
            if (!window.confirm(msg)) return;
            emitEvent(this, 'deleteProject', { tag });
            window.location.hash = '#projects';
        });
        const addForm = this.querySelector('form[data-add-task]');
        addForm.addEventListener('submit', (ev) => {
            ev.preventDefault();
            const tag = tagFromHash(window.location.hash);
            const raw = addForm.elements.description.value.trim();
            if (!tag || !raw) return;
            // A picked suggestion links that existing task; anything else adds a new one
            const existing = this.#linkMatch(raw);
            if (existing) emitEvent(this, 'linkProjectTask', { exid: String(existing.exid), tag });
            else emitEvent(this, 'addTask', { raw, exid: '', client: '', project: tag });
            addForm.reset();
        });
        const tasksSection = this.querySelector('[data-tasks]');
        tasksSection.addEventListener('change', (ev) => {
            if (ev.target.name !== 'complete') return;
            const exid = ev.target.closest('li[data-exid]')?.dataset.exid;
            if (exid) emitEvent(this, 'taskStatusChanged', { exid, status: ev.target.checked ? 'complete' : 'not-started' });
        });
        tasksSection.addEventListener('taskStatusChange', (ev) => {
            const exid = ev.target.closest('li[data-exid]')?.dataset.exid;
            if (exid && ev.detail?.status) emitEvent(this, 'taskStatusChanged', { exid, status: ev.detail.status });
        });
        this.querySelector('[data-uncategorized]').addEventListener('change', (ev) => {
            const select = ev.target.closest('select');
            const id = Number(select?.closest('[data-entry]')?.dataset.entry);
            if (select?.value && id) emitEvent(this, 'reassignEntry', { id, task: select.value });
        });

        this._onHashChange = () => {
            if (tagFromHash(window.location.hash)) {
                this.#render();
                this.#load();
            }
        };
        window.addEventListener('hashchange', this._onHashChange);
        this._onHashChange();
    }

    disconnectedCallback() {
        this.#unsubscribeSignals?.();
        this.#unsubscribeEntries?.();
        this.#unsubscribeState?.();
        window.removeEventListener('hashchange', this._onHashChange);
    }

    #load() {
        emitEvent(this, 'loadProjects');
        emitEvent(this, 'loadProjectEntries', { tag: tagFromHash(window.location.hash) });
    }

    #render() {
        const tag = tagFromHash(window.location.hash);
        if (!tag) return;
        const projects = this.#projects?.value || [];
        const error = this.#projectError?.value || '';
        const errorEl = this.querySelector('[data-error]');
        errorEl.textContent = error;
        errorEl.hidden = !error;
        if (error) this.#pendingTag = '';
        // After a rename, follow the project to its new tag once it's listed
        if (this.#pendingTag && this.#pendingTag !== tag && findProject(projects, this.#pendingTag)) {
            const next = this.#pendingTag;
            this.#pendingTag = '';
            window.location.hash = `${ROUTE}${encodeURIComponent(next)}`;
            window.dispatchEvent(new Event('hashchange'));
            return;
        }
        const project = findProject(projects, tag);
        this.querySelector('[data-missing]').hidden = !!project;
        this.querySelector('[data-found]').hidden = !project;
        if (!project) return;

        this.querySelector('[data-name]').textContent = project.name;
        const stat = (name, text) => { this.querySelector(`[data-stat="${name}"]`).textContent = text; };
        stat('progress', `${project.done}/${project.count} done (${Math.round(project.progress * 100)}%)`);
        this.#renderEditForm(tag, project);
        const uncategorized = round1dp(project.uncategorized || 0);
        stat('hours', `${round1dp(project.hours)}h${uncategorized > 0 ? ` (${uncategorized}h uncategorized)` : ''}`);
        stat('estimate', `${round1dp(project.estimate)}h`);

        // Task detail loads any task (incl. archived) on demand
        const taskHref = (task) => `#task/${encodeURIComponent(task.exid)}`;
        const dedicated = this.querySelector('[data-dedicated]');
        dedicated.hidden = !project.task;
        if (project.task) dedicated.querySelector('a').href = taskHref(project.task);

        // Timer logs to the project-task (uncategorized until moved to a member task)
        const timer = this.querySelector('[data-timer]');
        const ownExid = project.task ? String(project.task.exid) : '';
        const timing = !!ownExid && !!this.#newEntry?.value?.start && String(this.#newEntry.value.task) === ownExid;
        timer.hidden = !project.task;
        timer.querySelector('[name="start"]').hidden = timing;
        timer.querySelector('[name="stop"]').hidden = !timing;

        const entries = ownExid ? (this.#projectEntries?.value || []).filter(e => String(e.task) === ownExid) : [];
        const uncategorizedSection = this.querySelector('[data-uncategorized]');
        uncategorizedSection.hidden = !project.task || !entries.length;
        uncategorizedSection.querySelector('ul').replaceChildren(...entries.map(entry => {
            const li = document.createElement('li');
            li.className = 'row project-detail__entry';
            li.dataset.entry = entry.id;
            const label = document.createElement('span');
            label.textContent = entryLabel(entry);
            const select = document.createElement('select');
            select.setAttribute('aria-label', 'Move to task');
            const option = (text, value) => Object.assign(document.createElement('option'), { textContent: text, value });
            select.append(option('Move to task…', ''), ...project.tasks.map(task => option(task.description || task.exid, task.exid)));
            select.disabled = !project.tasks.length;
            li.append(label, select);
            return li;
        }));

        const children = this.querySelector('[data-children]');
        children.hidden = !project.children.length;
        children.querySelector('ol').replaceChildren(...project.children.map(child => {
            const li = document.createElement('li');
            li.append(projectCard(child));
            return li;
        }));

        this.#renderLinkOptions();
        this.querySelector('[data-tasks] ul').replaceChildren(...project.tasks.map(task => {
            const li = document.createElement('li');
            li.className = `row project-detail__task${isComplete(task) ? ' project-detail__task--done' : ''}`;
            li.dataset.exid = task.exid;
            const status = document.createElement('task-status');
            status.setAttribute('status', task.status || (isComplete(task) ? 'complete' : 'not-started'));
            status.append(Object.assign(document.createElement('input'), {
                type: 'checkbox', name: 'complete', checked: isComplete(task)
            }));
            const span = document.createElement('span');
            span.append(Object.assign(document.createElement('a'), {
                href: taskHref(task),
                textContent: task.description || task.exid
            }));
            if (task.due) span.append(` due ${formatDue(task.due)}`);
            li.append(status, span);
            return li;
        }));
    }

    // Refill name/due on navigation, or after a save while the user isn't mid-edit
    #renderEditForm(tag, project) {
        const { name, due } = this.querySelector('form[data-edit]').elements;
        const dirty = [name, due].some(input => input.value !== input.defaultValue);
        if (this.#renderedTag === tag && dirty) return;
        this.#renderedTag = tag;
        name.defaultValue = name.value = projectName(tag);
        due.defaultValue = due.value = project.due || '';
    }

    // Open tasks not in this project: unassigned first, then other projects' tasks
    #linkCandidates() {
        const tag = tagFromHash(window.location.hash);
        const project = findProject(this.#projects?.value || [], tag);
        if (!project) return [];
        const own = new Set([project.task, ...project.tasks].filter(Boolean).map(t => String(t.exid)));
        return (this.#linkableTasks?.value || [])
            .filter(t => !own.has(String(t.exid)) && !taskProjects(t).includes(tag));
    }

    // Suggestion value `description #exid` keeps same-named tasks apart
    #linkValue = (task) => `${task.description || task.exid} #${task.exid}`;

    // The candidate a typed value names: a picked suggestion, else an exact description match
    #linkMatch(value) {
        const candidates = this.#linkCandidates();
        const text = value.toLowerCase();
        return candidates.find(t => this.#linkValue(t).toLowerCase() === text)
            || candidates.find(t => String(t.description || '').trim().toLowerCase() === text);
    }

    #renderLinkOptions() {
        this.querySelector('#projectDetailLinkable').replaceChildren(...this.#linkCandidates().map(task =>
            Object.assign(document.createElement('option'), {
                value: this.#linkValue(task),
                label: taskProjects(task).length ? `Link · ${taskProjects(task).map(p => `+${p}`).join(' ')}` : 'Link · no project'
            })));
    }
});
