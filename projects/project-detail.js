// Project drill-down (#project/<tag>): totals (uncategorized split out), project-task link and timer,
// uncategorized entries (movable to member tasks), sub-projects and member tasks.
import { ContextRequestEvent } from '../utils/Context.js';
import { effect } from '../utils/Signal.js';
import emitEvent from '../utils/emitEvent.js';
import round1dp from '../utils/round1dp.js';
import { findProject } from '../utils/projects.js';
import { projectCard, formatDue } from './projects-page.js';

const ROUTE = '#project/';

const template = document.createElement('template');
template.innerHTML = /*html*/`
<div class="stack project-detail">
    <a href="#projects">&larr; Projects</a>
    <p data-missing hidden>Project not found.</p>
    <div class="stack" data-found hidden>
        <h3 class="h4 margin-0" data-name></h3>
        <dl class="stats-goals">
            <div><dt>Progress</dt><dd data-stat="progress"></dd></div>
            <div><dt>Due</dt><dd data-stat="due"></dd></div>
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
    #allTasks;
    #newEntry;
    #entries;
    #projectEntries;
    #unsubscribeSignals;
    #unsubscribeEntries;
    #unsubscribeState;

    connectedCallback() {
        if (!this.firstElementChild) this.append(template.content.cloneNode(true));

        this.dispatchEvent(new ContextRequestEvent('state', (state, unsubscribe) => {
            this.#projects = state.projects;
            this.#tasks = state.tasks;
            this.#allTasks = state.allTasksWithDeleted;
            this.#newEntry = state.newEntry;
            this.#entries = state.entries;
            this.#projectEntries = state.projectEntries;
            this.#unsubscribeState = unsubscribe;
            this.#unsubscribeSignals?.();
            this.#unsubscribeSignals = effect(() => this.#render(),
                ...[this.#projects, this.#tasks, this.#allTasks, this.#newEntry, this.#projectEntries].filter(Boolean));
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
        const project = findProject(this.#projects?.value || [], tag);
        this.querySelector('[data-missing]').hidden = !!project;
        this.querySelector('[data-found]').hidden = !project;
        if (!project) return;

        this.querySelector('[data-name]').textContent = project.name;
        const stat = (name, text) => { this.querySelector(`[data-stat="${name}"]`).textContent = text; };
        stat('progress', `${project.done}/${project.count} done (${Math.round(project.progress * 100)}%)`);
        stat('due', formatDue(project.due) || 'None');
        const uncategorized = round1dp(project.uncategorized || 0);
        stat('hours', `${round1dp(project.hours)}h${uncategorized > 0 ? ` (${uncategorized}h uncategorized)` : ''}`);
        stat('estimate', `${round1dp(project.estimate)}h`);

        // Task detail edits tasks held in memory: today's list plus recent tasks
        const editable = new Set([...(this.#tasks?.value || []), ...(this.#allTasks?.value || [])]
            .filter(t => t && !t.deleted).map(t => String(t.exid)));
        const taskHref = (task) => editable.has(String(task.exid)) ? `#task/${encodeURIComponent(task.exid)}` : '';

        const dedicated = this.querySelector('[data-dedicated]');
        dedicated.hidden = !(project.task && taskHref(project.task));
        if (!dedicated.hidden) dedicated.querySelector('a').href = taskHref(project.task);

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

        this.querySelector('[data-tasks] ul').replaceChildren(...project.tasks.map(task => {
            const li = document.createElement('li');
            li.className = isComplete(task) ? 'project-detail__task--done' : '';
            const href = taskHref(task);
            li.append(Object.assign(document.createElement(href ? 'a' : 'span'), {
                ...(href ? { href } : {}),
                textContent: task.description || task.exid
            }));
            if (task.due) li.append(` due ${formatDue(task.due)}`);
            return li;
        }));
    }
});
