import "./task-status.js";
import newtemplateItem from "../utils/newTemplateItem.js";

function nextPriority(current) {
    if (!current) return 'A';
    if (current === 'Z') return '';
    return String.fromCharCode(current.charCodeAt(0) + 1);
}

import { ContextRequestEvent } from "../utils/Context.js";
import { effect } from "../utils/Signal.js";
import emitEvent from "../utils/emitEvent.js";
import sortByTodoTxt from "../utils/sortByTodoTxt.js";
import timeLoop from "../utils/timeLoop.js";
import calcDuration, {
  formatDurationDecimal,
  hoursToMilliseconds,
} from "../utils/calcDuration.js";
import { playTripleBeep } from "../media.js";
import formatPrice from "../utils/formatPrice.js";
import getNetIncome from "../utils/getNetIncome.js";
import round1dp from "../utils/round1dp.js";
import { taskProjects, projectName, parseProjectInput, projectOwners } from "../utils/projects.js";
import { remainingEstimate } from "../utils/estimate.js";
import { groupByScheduled } from "../utils/schedule.js";
import { matchesTask, SEARCH_FIELDS } from "../utils/taskSearch.js";

const template = document.createElement("template");
template.innerHTML = /*html*/ `
<div>
    <div data-search-results hidden></div>
    <details class="upcoming" data-upcoming hidden>
        <summary>Upcoming <span class="opacity50" data-upcoming-count></span></summary>
        <div data-upcoming-days></div>
    </details>
    <ul data-task-totals class="tasks unstyled-list stack" style="--gap: 1.6em"></ul>
    <section class="border-top-1 text-align-right">
            <span class="opacity50">estimate remaining <time-duration data-estimate-total></time-duration></span>
            <span><time-duration data-duration-total></time-duration> <output class="opacity50" name="durationNetIncome"></output></span>
    </section>
    <div data-historical-tasks>
        <!-- Historical day sections will be appended here -->
    </div>
    <button type="button" class="load-more-btn" data-load-more>&#x25BC; Load previous day</button>
</div>`;

const taskForm = document.createElement("template");
taskForm.innerHTML = /*html*/ `
<form data-new-task class="margin-bottom-2">
    <div class="row">
        <div class="input-group row__col-2 task-input-wrap">
            <label for="newTask">Task</label>
            <input id="newTask" type="text" name="taskRaw" autocomplete="off">
            <button type="button" class="task-input-clear" aria-label="Clear search" hidden>&#x2715;</button>
        </div>
        <button type="submit">Add</button>
    </div>
    <details >
      <summary>More info</summary>
      <div class="row">
        <div class="input-group">
            <label for="newTaskExid">ID</label>
            <input id="newTaskExid" type="text" name="exid">
        </div>
        <div class="input-group">
            <label for="newTaskProject">project</label>
            <input id="newTaskProject" type="text" name="project" list="newTaskProjects" autocomplete="off">
            <datalist id="newTaskProjects"></datalist>
        </div>
        <div class="input-group">
            <label for="newTaskClient">client</label>
            <input id="newTaskClient" type="text" name="client">
        </div>
        <div class="input-group">
            <label for="newTaskEstimate">estimate (h)</label>
            <input id="newTaskEstimate" type="number" name="estimate" step="0.1" min="0" placeholder="0.8">
        </div>
        <div class="input-group">
            <label for="newTaskScheduled">scheduled</label>
            <input id="newTaskScheduled" type="date" name="scheduled" title="Hidden from today until this date">
        </div>
        <div class="input-group">
            <label for="newTaskDue">due</label>
            <input id="newTaskDue" type="date" name="due">
        </div>
      </div>
    </details>
</form>`;

const taskRow = document.createElement("template");
taskRow.innerHTML = /*html*/ `
<li data-exid="" class="task-item context-reveal" >
        <task-status class="task-item__complete">
          <input type="checkbox" name="complete" >
        </task-status>
        <button class="task-item__priority" name="priority" type="button" aria-label="Set priority"></button>
        <div class="task-item__content">
        <p class="task-item__details opacity50">
            <span data-task></span>
            <span data-project></span>
            <span data-context></span>
            <span data-client></span>
            <span data-due></span>
            <span data-estimate></span>
        </p>
        <p class="task-item__description" data-description></p>
        
        </div>
        <span class="row task-item__time"><time-duration data-task-total></time-duration></span>
        <span class="task-item__actions row context-reveal__item" hidden="hidden" data-actions>
            <button name="archive" type="button" data-style="subtle"><span class="sr-only">Archive</span><svg width=16 height=16><title>archive</title><use href="#icon-archive"></use></svg></button>
            <!-- Delete button hidden for now — will be relocated for permanent task deletion -->
            <!-- <button name="delete" type="button" data-style="subtle"><span class="sr-only">Delete</span><svg width=16 height=16><title>delete</title><use href="#icon-close"></use></svg></button> -->
            <button name="start" type="button" data-style="subtle"><span class="sr-only" data-label>Start</span><svg width=16 height=16><title>play</title><use href="#icon-play"></use></svg></button>
            <button name="stop" class="pulseOpacity" data-state="started" hidden type="button" data-style="subtle"><span class="sr-only" data-label>Stop</span><svg width=16 height=16><title>pause</title><use href="#icon-pause"></use></svg><pie-progress></pie-progress></pie-progress></button>
            <!-- Chevron must stay the right-most action -->
            <a name="details" href="#task/" class="task-item__details-link" data-style="subtle"><span class="sr-only">Edit task</span><svg width=16 height=16><title>edit task</title><use href="#icon-chevron-right"></use></svg></a>
        </span>
</li>`;

const historicalTaskRow = document.createElement("template");
historicalTaskRow.innerHTML = /*html*/ `
<li class="task-item task-item--readonly">
        <div class="task-item__complete">
          <span data-status-icon></span>
        </div>
        <div class="task-item__content">
        <p class="task-item__details opacity50">
            <span data-task></span>
            <span data-project></span>
            <span data-client></span>
        </p>
        <p class="task-item__description" data-description></p>
        </div>
        <span class="row task-item__time"><time-duration data-task-total></time-duration></span>
</li>`;

// Task scheduled (t:) after today: start it now or open it to reschedule
const upcomingTaskRow = document.createElement("template");
upcomingTaskRow.innerHTML = /*html*/ `
<li class="task-item task-item--readonly">
        <div class="task-item__content">
        <p class="task-item__details opacity50">
            <span data-task></span>
            <span data-project></span>
            <span data-client></span>
        </p>
        <p class="task-item__description" data-description></p>
        </div>
        <span class="task-item__actions row">
            <button name="start" type="button" data-style="subtle"><span class="sr-only">Start today</span><svg width=16 height=16><title>play</title><use href="#icon-play"></use></svg></button>
            <a name="details" href="#task/" class="task-item__details-link" data-style="subtle"><span class="sr-only">Edit task</span><svg width=16 height=16><title>edit task</title><use href="#icon-chevron-right"></use></svg></a>
        </span>
</li>`;

class TaskList extends HTMLElement {
  #clients;
  #tasks;
  #tasksIndex = {};
  #settings;
  #currentTask;
  #newEntry;
  #durationTotal;
  #historicalDays;
  #noMoreEntries;
  #upcomingTasks;
  #filterQuery;
  #filterFields;
  #archivedSearchResults;
  #taskPastTotals;
  #projectTags;
  #projectTaskExids;
  #allTasks;
  #searchResultsEl;
  #unsubscribe = {};
  constructor() {
    super();
    //implementation
    this.classList.add("stack");
    // TODO cleaner feature handling
    if (this.getAttribute("features")?.includes("add")) {
      this.appendChild(newtemplateItem(taskForm));
    }
    this.appendChild(newtemplateItem(template));
    this.newTaskForm = this.querySelector("[data-new-task]");
    this.elTotals = this.querySelector("[data-task-totals]");
    this.#searchResultsEl = this.querySelector("[data-search-results]");
    this.historicalContainer = this.querySelector("[data-historical-tasks]");
    this.loadMoreBtn = this.querySelector("[data-load-more]");
    this.upcomingEl = this.querySelector("[data-upcoming]");
    this.upcomingEl.addEventListener("click", (ev) => {
      const btn = ev.target.closest('button[name="start"]');
      if (btn) emitEvent(this, "startTask", { exid: btn.closest("[data-exid]").dataset.exid });
    });

    // Only show load-more on the main tasks page (with actions feature)
    if (this.getAttribute("features")?.includes("actions")) {
      this.loadMoreBtn.addEventListener("click", () => {
        this.loadMoreBtn.disabled = true;
        this.loadMoreBtn.textContent = "Loading...";
        emitEvent(this, "loadPreviousDay", {});
      });
    } else {
      this.loadMoreBtn.hidden = true;
    }

    const that = this;
    this.dispatchEvent(
      new ContextRequestEvent(
        "state",
        (state, unsubscribe) => {
          this.#tasks = state.tasks;
          this.#settings = state.settings;
          this.#clients = state.clients;
          this.#currentTask = state.currentTask;
          this.#newEntry = state.newEntry;
          this.#durationTotal = state.durationTotal;
          this.#filterQuery = state.filterQuery;
          this.#filterFields = state.filterFields;
          this.#archivedSearchResults = state.archivedSearchResults;
          this.#taskPastTotals = state.taskPastTotals;
          this.#projectTags = state.projectTags;
          this.#projectTaskExids = state.projectTaskExids;
          this.#allTasks = state.allTasksWithDeleted;

          this.#unsubscribe.signals = effect(
            this.update.bind(this),
            this.#tasks,
            this.#settings,
            this.#clients,
            this.#currentTask,
            this.#newEntry,
            this.#durationTotal,
            this.#taskPastTotals,
            this.#projectTags,
            this.#projectTaskExids
          );

          if (this.newTaskForm) {
            this.#unsubscribe.projectOptions = effect(
              this.renderProjectOptions.bind(this),
              this.#projectTags,
              this.#projectTaskExids
            );
          }

          this.#unsubscribe.tasksIndex = effect(
            this.indexTasks.bind(this),
            this.#tasks
          );

          this.#historicalDays = state.historicalDays;
          this.#noMoreEntries = state.noMoreEntries;

          this.#unsubscribe.historical = effect(
            this.renderHistorical.bind(this),
            this.#historicalDays,
            this.#noMoreEntries
          );

          // Upcoming (future-scheduled) tasks only on the main tasks page
          if (this.getAttribute("features")?.includes("actions") && state.upcomingTasks) {
            this.#upcomingTasks = state.upcomingTasks;
            this.#unsubscribe.upcoming = effect(this.renderUpcoming.bind(this), this.#upcomingTasks);
          }

          if (this.#filterQuery && this.#archivedSearchResults) {
            this.#unsubscribe.filter = effect(
              this.renderFilterResults.bind(this),
              this.#filterQuery,
              this.#filterFields,
              this.#archivedSearchResults,
              this.#tasks,
              this.#projectTags
            );
          }

          this.#unsubscribe.state = unsubscribe;
        },
        true
      )
    );

    timeLoop(1000, () => {
      let newEntry = this.#newEntry?.value,
        currentTask = this.#currentTask?.value,
        settings = this.#settings?.value;
      if (!newEntry || !currentTask) return;
      const activeTaskEl = this.elTotals.querySelector(
        '[data-timing-state="start"]'
      );
      if (!activeTaskEl) return;
      const { focusInterval } = settings;
      const { start } = newEntry;
      const { total = 0 } = currentTask;
      const duration = calcDuration({ start, end: new Date() });
      if (focusInterval && focusInterval > 0 && duration > focusInterval) {
        // FIXME should use unique event
        playTripleBeep();
        const { exid } = activeTaskEl.closest("[data-exid]")?.dataset || {};
        Notification.requestPermission().then(function (permission) {
          if (permission === "granted") {
            // Permission was granted, create a 
            const task = that.getTaskById(exid);
            new Notification(`Time's up for task ${task?.description || exid} (${exid})`, {
              body: `You have been working on this task for more than ${formatDurationDecimal(
                focusInterval || 0
              )} hours.`, 
              icon: "favicon.ico",
            });
          } else {
            // Permission was denied or not granted
            console.log("Permission not granted");
          }
        });
        emitEvent(that, "stopTask", {
          exid,
        });
      }

      this.renderNewTaskDuration(activeTaskEl, {
        start,
        total,
        focusInterval,
      });
    });
    // FIXME add form should be a separate web component
    if (this.getAttribute("features")?.includes("add")) {
      const primaryInput = this.newTaskForm.querySelector('input[name="taskRaw"]');
      const clearBtn = this.newTaskForm.querySelector('.task-input-clear');
      const inputGroup = primaryInput.closest('.input-group');

      // Spawn a new input row below the given reference input
      const spawnRow = (afterInput, value = '') => {
        // Wrap inputs in container if not already wrapped
        let container = inputGroup.querySelector('.batch-input-container');
        if (!container) {
          container = document.createElement('div');
          container.className = 'batch-input-container';
          primaryInput.replaceWith(container);
          container.append(primaryInput);
        }
        const newInput = document.createElement('input');
        newInput.type = 'text';
        newInput.name = 'taskRawExtra';
        newInput.value = value;
        // Remove row when emptied
        newInput.addEventListener('input', () => {
          if (!newInput.value && container.children.length > 1) {
            newInput.remove();
            // Unwrap container if only primary input remains
            if (container.children.length === 1) {
              container.replaceWith(primaryInput);
            }
          }
        });
        // Insert after the reference input
        afterInput.after(newInput);
        return newInput;
      };

      const clearFilter = () => {
        primaryInput.value = '';
        clearBtn.hidden = true;
        emitEvent(that, 'filterTasks', { query: '' });
      };

      // Filter as user types (disabled in batch mode)
      primaryInput.addEventListener('input', () => {
        const inBatchMode = !!inputGroup.querySelector('.batch-input-container');
        if (inBatchMode) return;
        clearBtn.hidden = !primaryInput.value;
        this.emitSearch();
      });

      // "More info" fields narrow the current search
      this.newTaskForm.addEventListener('input', (ev) => {
        if (SEARCH_FIELDS.includes(ev.target.name)) this.refineSearch();
      });

      // Escape clears filter
      primaryInput.addEventListener('keydown', (ev) => {
        if (ev.key === 'Escape') {
          ev.preventDefault();
          clearFilter();
        }
      });

      clearBtn.addEventListener('click', () => clearFilter());

      // Reset filter on navigation away from tasks
      this._handleHashChange = () => {
        if (window.location.hash !== '#tasks' && window.location.hash !== '') {
          clearFilter();
        }
      };
      window.addEventListener('hashchange', this._handleHashChange);

      // Handle multi-line paste
      primaryInput.addEventListener('paste', (ev) => {
        const text = ev.clipboardData?.getData('text') || '';
        if (!text.includes('\n')) return;
        ev.preventDefault();
        const lines = text.split(/\r?\n/).filter(l => l.trim());
        if (!lines.length) return;
        primaryInput.value = lines[0];
        // Clear filter since we're entering batch mode
        emitEvent(that, 'filterTasks', { query: '' });
        clearBtn.hidden = true;
        let lastInput = primaryInput;
        for (let i = 1; i < lines.length; i++) {
          lastInput = spawnRow(lastInput, lines[i]);
        }
      });

      // Handle Ctrl+Enter to spawn new row
      primaryInput.addEventListener('keydown', (ev) => {
        if (ev.ctrlKey && ev.key === 'Enter') {
          ev.preventDefault();
          // Clear filter when entering batch mode
          emitEvent(that, 'filterTasks', { query: '' });
          clearBtn.hidden = true;
          const newInput = spawnRow(primaryInput);
          newInput.focus();
        }
      });

      // Also allow Ctrl+Enter on extra rows
      inputGroup.addEventListener('keydown', (ev) => {
        if (ev.ctrlKey && ev.key === 'Enter' && ev.target.name === 'taskRawExtra') {
          ev.preventDefault();
          const newInput = spawnRow(ev.target);
          newInput.focus();
        }
      });

      this.newTaskForm.addEventListener("submit", function addTask(ev) {
        ev.preventDefault();
        const elExid = ev.target.elements.exid;
        const elClient = ev.target.elements.client;
        const elEstimate = ev.target.elements.estimate;
        const elProject = ev.target.elements.project;
        const elScheduled = ev.target.elements.scheduled;
        const elDue = ev.target.elements.due;
        const container = inputGroup.querySelector('.batch-input-container');
        const extraInputs = container
          ? Array.from(container.querySelectorAll('input[name="taskRawExtra"]'))
          : [];

        if (extraInputs.length > 0) {
          // Batch mode: collect all input values
          const allInputs = [primaryInput, ...extraInputs];
          const tasks = allInputs
            .map(input => input.value.trim())
            .filter(Boolean)
            .map(raw => ({ raw }));
          if (tasks.length) {
            emitEvent(that, "addTasks", { tasks });
          }
          // Remove extra inputs and unwrap container
          for (const input of extraInputs) input.remove();
          if (container) container.replaceWith(primaryInput);
          primaryInput.value = "";
        } else {
          // Single task mode (preserves manual exid/client)
          emitEvent(that, "addTask", {
            raw: primaryInput.value,
            exid: elExid.value,
            client: elClient.value,
            estimate: elEstimate.value,
            project: elProject.value,
            scheduled: elScheduled.value,
            due: elDue.value,
          });
          primaryInput.value = "";
          clearBtn.hidden = true;
          emitEvent(that, "filterTasks", { query: "" });
        }
        elExid.value = "";
        elClient.value = "";
        elEstimate.value = "";
        elProject.value = "";
        elScheduled.value = "";
        elDue.value = "";

        // Close the details element
        const detailsElement = ev.target.querySelector('details');
        if (detailsElement) {
          detailsElement.open = false;
        }
      });
    }
    this.addEventListener("change", function toggleTaskComplete(ev) {
      switch (ev.target.name) {
        case "complete":
          emitEvent(that, "taskComplete", {
            exid: ev.target.closest("li").querySelector("[data-task]")
              .innerText,
            complete: ev.target.checked,
          });
          break;
      }
    });

    this.addEventListener("taskStatusChange", function handleTaskStatusChange(ev) {
      const status = ev.detail?.status;
      const exid = ev.target.closest("li")?.querySelector("[data-task]")?.innerText;
      if (!exid || !status) return;
      emitEvent(that, "taskStatusChanged", { exid, status });
    });

    this.addEventListener("click", function handlePriorityClick(ev) {
      const btn = ev.target.closest('[name="priority"]');
      if (!btn) return;
      const li = btn.closest('[data-exid]');
      if (!li) return;
      const exid = li.dataset.exid;
      const priority = nextPriority(btn.dataset.priority || '');
      emitEvent(that, "taskPriorityChanged", { exid, priority });
    });

    this.addEventListener("click", function handleArchiveAction(ev) {
      if (ev.target.closest("button") && ev.target.closest("[data-exid]")) {
        const btn = ev.target.closest("button");
        if (!btn.name) return; // skip anonymous buttons (e.g. add-to-today)
        emitEvent(that, btn.name + "Task", {
          exid: btn.closest("[data-exid]").dataset.exid,
        });
        return false;
      }
    });
  }

  disconnectedCallback() {
    this.#unsubscribe.signals?.();
    this.#unsubscribe.state?.();
    this.#unsubscribe.tasksIndex?.();
    this.#unsubscribe.historical?.();
    this.#unsubscribe.upcoming?.();
    this.#unsubscribe.filter?.();
    this.#unsubscribe.projectOptions?.();
    if (this._handleHashChange) {
      window.removeEventListener('hashchange', this._handleHashChange);
    }
  }

  update() {
    this.renderTasks({
      settings: this.#settings.value,
      tasks: this.#tasks.value,
      durationTotal: this.#durationTotal.value,
      pastTotals: this.#taskPastTotals.value,
    });

  }

  // A task owning a project tag (`project:<tag>`; duplicate claims stay plain tasks)
  isProjectTask(task) {
    return (this.#projectTaskExids?.value || []).includes(String(task?.exid ?? ''));
  }

  renderProjectOptions() {
    const datalist = this.newTaskForm?.querySelector("datalist");
    if (!datalist) return;
    datalist.replaceChildren(...(this.#projectTags?.value || []).map((tag) => {
      const option = document.createElement("option");
      option.value = tag;
      return option;
    }));
  }

  // Fills the add form's Project field (choosing a project never adds or times its project-task)
  useProject(tag) {
    if (!this.newTaskForm) return;
    const field = this.newTaskForm.elements.project;
    const tags = parseProjectInput(field.value);
    const next = tags.includes(tag) ? tags : [...tags, tag];
    field.value = next.length > 1 ? next.map((t) => `+${t}`).join(" ") : next[0];
    const details = this.newTaskForm.querySelector("details");
    if (details) details.open = true;
    this.refineSearch();
  }

  emitSearch() {
    const { elements } = this.newTaskForm;
    emitEvent(this, "filterTasks", {
      query: elements.taskRaw.value,
      fields: Object.fromEntries(SEARCH_FIELDS.map((name) => [name, elements[name].value])),
    });
  }

  // Re-runs the search with the current fields; does nothing when not searching (incl. batch mode)
  refineSearch() {
    if ((this.#filterQuery?.value || "").trim() && this.newTaskForm.elements.taskRaw.value.trim()) this.emitSearch();
  }

  // One link per +tag, each to its project page
  renderProjectLinks(container, tags = []) {
    container.replaceChildren(...tags.flatMap((tag, i) => {
      const link = document.createElement("a");
      link.href = `#project/${encodeURIComponent(tag)}`;
      link.textContent = `+${tag.replace(/_/g, ' ')}`;
      return i ? [" ", link] : [link];
    }));
  }

  highlightMatch(value, query) {
    // exids parsed from todo.txt / imports can be numbers
    const text = value == null ? '' : String(value);
    if (!text || !query) return document.createTextNode(text);
    const idx = text.toLowerCase().indexOf(query.toLowerCase());
    if (idx === -1) return document.createTextNode(text);
    const frag = document.createDocumentFragment();
    frag.append(document.createTextNode(text.slice(0, idx)));
    const mark = document.createElement('mark');
    mark.className = 'search-highlight';
    mark.textContent = text.slice(idx, idx + query.length);
    frag.append(mark);
    frag.append(document.createTextNode(text.slice(idx + query.length)));
    return frag;
  }

  renderFilterResults() {
    const query = this.#filterQuery?.value || '';
    const archived = this.#archivedSearchResults?.value || [];
    const tasks = this.#tasks?.value || [];
    const q = query.trim().toLowerCase();

    const isFiltering = q.length > 0;
    const searchEl = this.#searchResultsEl;
    if (!searchEl) return;

    const hasActions = this.getAttribute('features')?.includes('actions');

    // Toggle between filter view and normal view
    searchEl.hidden = !isFiltering;
    this.elTotals.hidden = isFiltering;
    const totalsSection = this.elTotals.nextElementSibling;
    if (totalsSection) totalsSection.hidden = isFiltering;
    if (this.historicalContainer) this.historicalContainer.hidden = isFiltering;
    if (this.upcomingEl) this.upcomingEl.hidden = isFiltering || !(this.#upcomingTasks?.value || []).length;
    // Load-more button is only relevant on the main task page (actions feature)
    if (hasActions && this.loadMoreBtn) this.loadMoreBtn.hidden = isFiltering;

    if (!isFiltering) {
      searchEl.innerHTML = '';
      return;
    }

    // Projects matching by tag, name or their project-task's description
    const owners = projectOwners([...tasks, ...(this.#allTasks?.value || [])]);
    const projectMatches = (this.#projectTags?.value || []).filter(tag => {
      const task = owners[tag];
      return tag.toLowerCase().includes(q) ||
        projectName(tag).toLowerCase().includes(q) ||
        task?.description?.toLowerCase().includes(q);
    });

    // Filter today's tasks (project-tasks are listed under Projects instead)
    const todayMatches = tasks.filter(t => {
      if (!t || !t.exid || this.isProjectTask(t)) return false;
      return matchesTask(t, q, this.#filterFields?.value);
    });

    searchEl.innerHTML = '';

    // PROJECTS section
    if (projectMatches.length > 0) {
      const label = document.createElement('p');
      label.className = 'search-section-label';
      label.textContent = 'Projects';
      searchEl.append(label);
      const ul = document.createElement('ul');
      ul.className = 'tasks unstyled-list stack';
      for (const tag of projectMatches) {
        const li = document.createElement('li');
        li.className = 'task-item task-item--project-result';
        li.dataset.projectResult = tag;
        const link = document.createElement('a');
        link.className = 'task-item__content';
        link.href = `#project/${encodeURIComponent(tag)}`;
        link.append(this.highlightMatch(`+${projectName(tag)}`, query));
        const useBtn = document.createElement('button');
        useBtn.type = 'button';
        useBtn.dataset.style = 'subtle';
        useBtn.textContent = 'Use project';
        useBtn.addEventListener('click', () => this.useProject(tag));
        li.append(link, useBtn);
        ul.append(li);
      }
      searchEl.append(ul);
    }

    // TODAY section
    if (todayMatches.length > 0) {
      const label = document.createElement('p');
      label.className = 'search-section-label';
      label.textContent = 'Today';
      searchEl.append(label);
      const ul = document.createElement('ul');
      ul.className = 'tasks unstyled-list stack';
      ul.style.setProperty('--gap', '1.6em');
      for (const task of [...todayMatches].sort(sortByTodoTxt)) {
        const existingEl = [...this.elTotals.children].find((el) => el.dataset.exid === String(task.exid));
        if (existingEl) {
          ul.append(existingEl.cloneNode(true));
        } else {
          const item = newtemplateItem(taskRow);
          this.renderTask(item, task);
          ul.append(item);
        }
      }
      searchEl.append(ul);
    }

    // ARCHIVED section
    if (archived.length > 0) {
      const label = document.createElement('p');
      label.className = 'search-section-label';
      label.textContent = 'Archived';
      searchEl.append(label);
      const ul = document.createElement('ul');
      ul.className = 'tasks unstyled-list stack';
      ul.style.setProperty('--gap', '1.6em');
      for (const task of archived.filter(t => !this.isProjectTask(t))) {
        const li = document.createElement('li');
        li.className = 'task-item task-item--archived-result';
        li.dataset.exid = task.exid;

        const desc = document.createElement('span');
        desc.className = 'task-item__content';
        const details = document.createElement('p');
        details.className = 'task-item__details opacity50';
        details.append(this.highlightMatch(task.exid ?? '', query));
        if (taskProjects(task).length) details.append(document.createTextNode(` ${taskProjects(task).map(p => `+${p.replace(/_/g, ' ')}`).join(' ')}`));
        if (task.context) details.append(document.createTextNode(` @${task.context}`));
        if (task.client) details.append(document.createTextNode(` client:${task.client}`));
        desc.append(details);
        if (task.description) {
          const descP = document.createElement('p');
          descP.className = 'task-item__description';
          descP.append(this.highlightMatch(task.description, query));
          desc.append(descP);
        }

        const addBtn = document.createElement('button');
        addBtn.type = 'button';
        addBtn.className = 'task-item__add-to-today';
        addBtn.dataset.style = 'subtle';
        addBtn.textContent = '+ Add to today';
        addBtn.addEventListener('click', () => {
          emitEvent(this, 'addArchivedToToday', { exid: task.exid });
        });

        li.append(desc, addBtn);
        ul.append(li);
      }
      searchEl.append(ul);
    }

    // CREATE row — always shown at bottom
    const createRow = document.createElement('div');
    createRow.className = 'search-create-row';
    const createBtn = document.createElement('button');
    createBtn.type = 'button';
    createBtn.className = 'search-create-btn';
    createBtn.textContent = `+ Create "${query}" as a new task`;
    // Same as the form's Add button, so the "More info" fields are saved too
    createBtn.addEventListener('click', () => this.newTaskForm?.requestSubmit());
    createRow.append(createBtn);
    searchEl.append(createRow);
  }

  getTaskById(exid) {
    return this.#tasksIndex[exid] || null;
  }

  indexTasks() {
    this.#tasksIndex = {};
    for (const task of this.#tasks.value) {
      this.#tasksIndex[task.exid] = task;
    }
  }

  renderTasks({ tasks = [], settings = {}, durationTotal = 0, pastTotals = {} }) {
    const elTotals = this.elTotals;

    // Project-tasks are reached via their project page; a running one stays visible
    let toRender = tasks.filter((x) => x && x.exid && (!this.isProjectTask(x) || x.timingState === "start"));
    toRender = toRender.sort(sortByTodoTxt);

    // Build map of existing elements by exid so we can reuse them
    const existingItems = {};
    for (const child of elTotals.children) {
      if (child.dataset.exid) existingItems[child.dataset.exid] = child;
    }

    // Clear and rebuild in sorted order, reusing existing elements
    while (elTotals.firstChild) elTotals.removeChild(elTotals.firstChild);

    for (let task of toRender) {
      const item = existingItems[task.exid] || newtemplateItem(taskRow);
      elTotals.append(item);
      this.renderTask(item, task);
    }
    const el = this;
    const estimateRemaining = toRender.reduce((sum, task) => sum + remainingEstimate(task, pastTotals[task.exid]), 0);
    el.querySelector("[data-estimate-total]").setAttribute("hours", Math.round(estimateRemaining * 100) / 100);
    // TODO: convert to component
    const elDurationTotal = el.querySelector("[data-duration-total]");
    elDurationTotal.setAttribute("hours", durationTotal);
    el.querySelector('[name="durationNetIncome"]').value = formatPrice(
      getNetIncome(durationTotal || 0, settings.rate || 0, settings.tax || 0)
    );
  }

  renderTask(
    item,
    task
  ) {
    const {
      exid,
      context = "",
      client = "",
      due = "",
      estimate = "",
      timingState = "stop",
      description = "",
      total = 0,
      complete = false,
      status = null,
      priority = "",
    } = task;
    item.dataset.exid = exid;
    const taskStatusEl = item.querySelector("task-status");
    taskStatusEl.setAttribute("status", status || (complete ? "complete" : "not-started"));
    item.querySelector("[data-task]").innerText = exid;
    this.renderProjectLinks(item.querySelector("[data-project]"), taskProjects(task));
    item.querySelector("[data-context]").innerText = context ? `@${context}` : '';
    item.querySelector("[data-client]").innerText = client ? `client:${client}` : '';
    item.querySelector("[data-due]").innerText = due ? `due:${due}` : '';
    item.querySelector("[data-estimate]").innerText = estimate ? `estimate:${estimate}` : '';
    const priorityBtn = item.querySelector('[name="priority"]');
    if (priorityBtn) {
        priorityBtn.textContent = priority || '';
        priorityBtn.dataset.priority = priority || '';
        priorityBtn.setAttribute('aria-label', priority ? `Priority ${priority}` : 'Set priority');
    }
    item.querySelector('[name="details"]').href = `#task/${encodeURIComponent(exid)}`;
    const elDesc = item.querySelector("[data-description]");
    elDesc.innerText = description;
    elDesc.hidden = description.length == 0;
    const hasActions = this.getAttribute("features")?.includes("actions");
    item.querySelector("[data-actions]").hidden = !hasActions;
    item.dataset.state = "start" == timingState ? "active" : "inactive";
    const elTotal = item.querySelector("[data-task-total]");
    elTotal.setAttribute("hours", total);
    if (hasActions) {
      item.dataset.timingState = timingState;

      elTotal.classList.toggle("pulseOpacity", "start" == timingState);
      item.querySelector('[name="start"]').hidden = "start" == timingState;
      item.querySelector('[name="stop"]').hidden = "stop" == timingState;
    }
  }

  // FIXME could be split out a little better
  renderNewTaskDuration(el, { start, total, focusInterval } = {}) {
    const duration = calcDuration({ start, end: new Date() }, "milliseconds");

    el.dataset.state = start ? "active" : "inactive";
    const pieProgress = el.querySelector("pie-progress");
    pieProgress.setAttribute(
      "percent",
      duration / hoursToMilliseconds(focusInterval)
    );
    const elDuration = el.querySelector("[data-task-total]");
    elDuration.setAttribute("duration", hoursToMilliseconds(total) + duration);
    elDuration.dataset.state = start ? "started" : "stopped";
  }

  // Future-scheduled tasks grouped by day, furthest first
  renderUpcoming() {
    const tasks = this.#upcomingTasks?.value || [];
    const filtering = !!(this.#filterQuery?.value || '').trim();
    this.upcomingEl.hidden = filtering || !tasks.length;
    this.upcomingEl.querySelector("[data-upcoming-count]").textContent = `(${tasks.length})`;
    this.upcomingEl.querySelector("[data-upcoming-days]").replaceChildren(
      ...groupByScheduled(tasks).map(({ date, tasks: dayTasks }) => {
        const section = document.createElement("section");
        section.className = "day-section day-section--upcoming";
        section.dataset.date = date;
        const header = document.createElement("h3");
        header.className = "day-header";
        const time = document.createElement("time");
        time.dateTime = date;
        // Noon avoids the date shifting across time zones
        time.textContent = new Date(`${date}T12:00:00`).toLocaleDateString("en-US", { weekday: "short", day: "numeric", month: "short" });
        header.append(time);
        const ul = document.createElement("ul");
        ul.className = "tasks unstyled-list stack";
        ul.append(...[...dayTasks].sort(sortByTodoTxt).map((task) => {
          const item = upcomingTaskRow.content.cloneNode(true).querySelector("li");
          item.dataset.exid = task.exid;
          item.querySelector("[data-task]").textContent = task.exid || "";
          this.renderProjectLinks(item.querySelector("[data-project]"), taskProjects(task));
          item.querySelector("[data-client]").textContent = task.client ? `client:${task.client}` : "";
          const desc = item.querySelector("[data-description]");
          desc.textContent = task.description || "";
          desc.hidden = !task.description;
          item.querySelector('[name="details"]').href = `#task/${encodeURIComponent(task.exid)}`;
          return item;
        }));
        section.append(header, ul);
        return section;
      })
    );
  }

  renderHistorical() {
    const days = this.#historicalDays?.value || [];
    const noMore = this.#noMoreEntries?.value || false;

    // Clear and re-render all historical day sections
    this.historicalContainer.innerHTML = "";
    for (const day of days) {
      const tasksWithTotals = day.tasks.map(t => ({
        ...t,
        total: day.taskTotals[t.exid] || 0,
      }));
      this.renderHistoricalTaskDay(day.date, tasksWithTotals, day.taskTotals);
    }

    // Update button state
    if (noMore) {
      this.loadMoreBtn.textContent = "No more entries";
      this.loadMoreBtn.disabled = true;
    } else {
      this.loadMoreBtn.disabled = false;
      this.loadMoreBtn.textContent = "\u25BC Load previous day";
    }
  }

  renderHistoricalTaskDay(date, tasks, taskTotals) {
    const section = document.createElement("section");
    section.className = "day-section day-section--historical";
    section.dataset.date = date.toISOString().slice(0, 10);

    // Day header
    const header = document.createElement("h3");
    header.className = "day-header";
    const dateLabel = document.createElement("span");
    dateLabel.textContent = date.toLocaleDateString("en-US", {
      weekday: "short",
      day: "numeric",
      month: "short",
    });
    header.appendChild(dateLabel);

    const dayTotal = Object.values(taskTotals).reduce((sum, t) => sum + t, 0);
    const totalLabel = document.createElement("span");
    totalLabel.textContent = `${round1dp(dayTotal)}h`;
    header.appendChild(totalLabel);
    section.appendChild(header);

    // Task list
    const ul = document.createElement("ul");
    ul.className = "tasks unstyled-list stack";
    ul.style.setProperty("--gap", "1.6em");

    for (const task of tasks) {
      const item = historicalTaskRow.content.cloneNode(true).querySelector("li");

      const statusIcon = item.querySelector("[data-status-icon]");
      if (task.complete || task.status === "complete") {
        statusIcon.textContent = "\u2713";
      }

      item.querySelector("[data-task]").textContent = task.exid || "";
      this.renderProjectLinks(item.querySelector("[data-project]"), taskProjects(task));
      item.querySelector("[data-client]").textContent = task.client
        ? `client:${task.client}`
        : "";

      const descEl = item.querySelector("[data-description]");
      descEl.textContent = task.description || "";
      descEl.hidden = !task.description;

      const totalEl = item.querySelector("[data-task-total]");
      totalEl.setAttribute("hours", task.total || 0);

      ul.appendChild(item);
    }

    section.appendChild(ul);

    // Day total footer
    const footer = document.createElement("section");
    footer.className = "border-top-1 text-align-right";
    footer.innerHTML = `<span>${round1dp(dayTotal)}h</span>`;
    section.appendChild(footer);

    this.historicalContainer.appendChild(section);
  }
}

window.customElements.define("task-list", TaskList);
