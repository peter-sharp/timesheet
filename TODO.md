# TODO.md — File System Access API: Two-Way Sync with todo.txt / done.txt

## Features Implemented

### ✅ Upcoming order, search fields, snow while tracking (v1.41.0)

- **Upcoming** lists days furthest first (`groupByScheduled`), running down towards today.
- Fix: search's **+ Create** ignored the **More info** fields; it now submits the add form, so both buttons behave the same.
- **More info** fields also narrow task results (`filterFields` signal; `matchesTask` in `utils/taskSearch.js` is shared by
  today's list and `searchArchivedTasks`). The Projects section isn't narrowed, so a second project can still be picked.
- `<focus-snow>`: CSS-animated snow in three depth layers behind the page while a timer runs; `snowEffect` setting (on by default).
- Tests: `tests/search-fields.test.js`, `tests/focus-snow.test.js`, `e2e/search-fields.spec.cjs`, `e2e/focus-snow.spec.cjs`.
- Known issue: `serviceWorker.js` caches `./tasks/tasks.js`, which doesn't exist, so `cache.addAll` (and the install) fails.

### ✅ Fix lost adds on reload; e2e suite brought up to date (v1.40.1)

- Bug: `addTask`, `changedEntry` (timeline new/edited entry) and `fillGap` handlers await the DB (`ensureTask`, archived
  lookup) before changing state, but `handleStateEvent` saved straight after calling them, so the save ran first and a
  new task or entry was lost on reload. They now go through `persistAfter()`, which saves once the handler finishes.
- E2E specs updated to current UI: entries are `<details data-id>` (`openFirstEntry` helper), rows render
  `client:x`/`+proj` (stripped in `getTaskItems`), DB opened at its current version, focus interval default 50 min,
  Settings route exists, multi-line batch add via paste.
- Tests for removed UI rewritten against what replaced it: prev-tasks datalist → `past-task-search.spec.cjs`
  (search + Add to today); per-row delete button (hidden pending relocation) → archive tests in `task-crud.spec.cjs`.
- Possible follow-up: `index.html` `section#settings` and `settings-form`'s `form#settings` share an id.

### ✅ Date pickers for scheduled and due dates (v1.40.0)

- Add form **More info** has `scheduled` and `due` date pickers (single-task add only, like exid/client); they override
  `t:`/`due:` typed in the task text. Task detail **Due** is a date picker (falls back to text for non-ISO dues).
- Fix: `due:` typed in the add box (single and batch) was parsed but dropped; it's now kept.
- Tests: `tests/scheduled-tasks.test.js`, `e2e/scheduled-tasks.spec.cjs`.

### ✅ Schedule tasks with a start date, `t:YYYY-MM-DD` (v1.39.0)

- todo.txt threshold add-on `t:` round-trips as `task.scheduled` (`utils/schedule.js`; legacy `metadata.t` is still read).
- A task scheduled after today stays off today's list (`getTasksModifiedToday`, `_addOpenTasksToToday` and so
  carry-over / open todo.txt lines skip it; `_moveFutureTasksOff` takes it off after add, edit or inbound sync).
- On load and day rollover `_addScheduledTasksToToday` lists open tasks whose date has arrived; they carry over until
  complete. Starting a future task (or logging time on it) moves its date to today.
- `upcomingTasks` signal (from `getScheduledTasks`) feeds a collapsed **Upcoming** section on the tasks page, grouped
  by day with start/edit buttons; upcoming tasks are still written to todo.txt. Task detail has a **Scheduled** date field.
- Tests: `tests/scheduled-tasks.test.js`, `e2e/scheduled-tasks.spec.cjs`.
- Possible follow-ups: scheduled tasks on past day sections even when not worked; drag a task onto a day.

### ✅ Delete projects (v1.38.0)

**Delete project** button on the project page (native `confirm()`, then back to `#projects`).
- `deleteProject` event → `handleDeleteProject` in `app-context.js`: removes the `+tag` from every task
  (members, archived members; sub-project project-tasks lose their parent tag, so they become top-level),
  drops duplicate `project:<tag>` claims, soft-deletes the owning project-task (entries kept) and stops its timer.
- Tests: `tests/project-delete.test.js`. E2E pending: delete from the page and land on the projects list.
- Possible follow-up: undo / restore a deleted project.

### ✅ A second open tab no longer reverts todo.txt edits (v1.37.1)

**Problem:** edits made in todo.txt showed up, then silently reverted. With the app open in two tabs/windows
(or tab + installed PWA), the tab that didn't apply the edit still held the old tasks in memory. Both tabs share
the stored last-synced base, so that tab saw "no external change", rendered its stale view tasks (which win over
file lines in `renderFiles`) and wrote them back to the file and the DB.
- `persistState` posts on a `BroadcastChannel('timesheet-state')`; other tabs `_reloadFromStore()`.
- Guard in `_syncFilesOnce`: each tab remembers the base it last wrote (`_syncedBases`); if the stored base
  differs, another tab synced since, so it reloads from the store before rendering.
- E2E: two-tab tests in `e2e/todo-txt-inbound.spec.cjs` (with and without the broadcast).
- Possible follow-up: same stale-tab overwrite can still happen for app-only edits made in a tab that missed a
  broadcast (no file linked); consider a write stamp in the store.

### ✅ todo.txt edits refresh task & project lists, with a sync status line (v1.37.0)

**Problem:** adding tasks/projects to todo.txt could leave the lists unchanged with no explanation.
- Projects page only rebuilt on navigation; now `_applyInbound` re-runs `handleLoadProjects` once the page has loaded it.
- Lines added in the file had no `creationDate`, so a project with no `due:` and no logged time got no default
  due date and was hidden. Imported lines now get `creationDate` = import time (written back to the file).
- Lines without `#exid` keep the same generated exid across retried sync passes (`assignMissingExids` `pending` map)
  so a file saved mid-sync can't add them twice.
- New `fileSyncStatus` signal + `<file-sync-status>` footer item: last sync time, added/updated/removed counts,
  "access needed" with an **Allow access** button (`grantFileAccess`), errors, and per-line warnings
  (edit to a task deleted in the app, duplicate `#exid`, `project:<tag>` already owned by another task).
- E2E: `server.cjs` static server (config referenced a missing `server.js`), `PW_CHROMIUM_PATH` to use a
  preinstalled browser, `e2e/todo-txt-inbound.spec.cjs`; removed stale `file-sync-merge.spec.cjs` (tested the
  removed `mergeTasks`); `seedFileHandle` uses a real OPFS handle and the current DB version.

### Known: stale e2e specs (pre-existing)

~34 Playwright specs fail on main before this change (batch-add, entry-crud, play-pause, prev-tasks-history,
rollover-timestamp, state-management, task-crud, today-filter, totals, ...) — selectors/APIs drifted from the UI.

### ✅ Edit projects and their tasks from the project page (v1.35.0)

- Project detail: **Name** / **Due** form (replaces the read-only Due stat). Only changed fields are sent to
  `updateProject({ tag, name?, due? })`. Renaming retags every task (today's, stored, archived), the project-task's
  `project:<tag>` and sub-projects' parent tag, then the page follows the new tag. A name already used by any tag sets
  the new `projectError` signal and changes nothing. A due date on a tag-only project creates its project-task
  (`addProject`); a blank due clears an owner's explicit due.
- Tasks list: per-task status (`task-status`; off-today tasks are written to the DB without joining today), every task
  links to task detail (task detail now `loadTask`s tasks not held in memory), one **Add a task** field (v1.36.0: merged with
  the former link picker): its datalist suggests the new `linkableTasks` signal (open, non-project tasks; no-project
  tasks first) as `description #exid`; a picked suggestion or exact description match calls
  `linkProjectTask({ exid, tag })`, else `addTask` tags a new task with the project (joins today).
- `knownTasks` / `changeTasks` helpers in `app-context.js`; `loadProjects` merges today's in-memory tasks over DB copies.
- Task detail **Back**/**Cancel**/**Save** return to the page it was opened from (e.g. the project page; v1.35.1).
- E2E: `e2e/project-edit.spec.cjs` (rename, clash error, tick done, add/link, archived task round-trip). Not yet run:
  `server.js` (Playwright's webServer) is gitignored, so it is absent in fresh clones.

### ✅ Project-tasks own their tag via `project:<tag>` (v1.34.0)

- Replaces the `type:project` marker (never released; DB v11 rewritten in place): `metadata.project` both marks a
  project-task and names the tag it owns, so its exid is free (`#T42 ... project:webapp-2026`, members `+webapp-2026`).
- `projectOwners(tasks)` / `projectTaskTag` in `utils/projects.js`: duplicate claims — exid equal to the tag wins, else
  the oldest, then lowest exid; losers are ordinary tasks (and members if tagged).
- New `projectTaskExids` signal (owners' exids) drives hiding in the task list; `loadProjectEntries({ tag })` resolves
  the owner; project page timer / uncategorized entries use the owner's exid.
- `addProject`: updates the tag's owner, else a task whose exid is the tag, else adds a task with exid = tag.

### ✅ Uncategorized project time (v1.33.0)

- `buildProjects` adds `uncategorized` (hours on the project-task itself, rolled up from children); `hours` unchanged.
  `loadProjects` merges today's in-memory entries over DB copies.
- New `projectEntries` signal + `loadProjectEntries({ exid })` (read-only) and `reassignEntry({ id, task })`: today's
  entries update in memory and persist; older ones via `db.updateEntry`; then past totals, projects and the list reload.
- Project detail: hours shows the split, **Uncategorized time** section (per-entry "Move to task" select of member
  tasks), **Start/Stop project timer** (`startTask` now pulls a task off today's list onto it first). Reloads on
  `entries` changes while open.
- Timeline: `#entryTasks` datalist restored on the new-entry and entry task fields (removed in 2b7e76f; the task-list
  search doesn't serve these fields): today's tasks, recent, then project-tasks.
- Follow-ups: historical day sections already loaded on the tasks/timeline pages keep stale per-task totals after an
  older entry is moved (until reloaded); splitting one entry across tasks isn't supported.

### ✅ Project-tasks are the only source of project data (v1.32.0, DB v11)

- A project-task is marked explicitly (superseded in v1.34.0 by `project:<tag>`; was `type:project`; round-trips as
  unknown metadata). `isProjectTask` / `markProjectTask` in `utils/projects.js`. The implicit rule (exid matches a
  `+tag`) is gone after migration.
- DB v11 (`migrateProjectsToTasks` in `timesheetDb.js`, run when `oldVersion` is 1–10): marks implicit project-tasks,
  turns stored projects into project-tasks (stored due/parent fill blanks), converts legacy `project` strings to
  `projects`, replaces the `project` index with a multiEntry `projects` index and deletes the `projects` store.
  Upgrade callbacks now receive `oldVersion`.
- `buildProjects(tasks, hours, lastEntry)` (no `stored` argument); a self-tagged project-task isn't its own member.
  `projectOptions(projects)` lists project tags only; task detail suggests `projectTags`.
- `addProject` always creates/marks the project-task (description defaults to the name); an existing off-today task
  is updated in place.
- Task detail edits tasks off today's list (from `allTasksWithDeleted`); `updateTask` writes those to the DB.
  Project detail links every in-memory task, incl. its project-task.
- Follow-up: tasks older than the 500 most recent aren't in memory, so their task detail shows "not found".

### ✅ Project-tasks hidden from the task list (v1.31.0)

- New `projectTags` signal in `app-context.js` (every `+tag` from in-memory tasks plus stored projects, recomputed on
  `tasks` / `allTasksWithDeleted` changes); a task whose exid is in it is a project-task.
- Task list hides project-task rows (unless timing), renders one `#project/<tag>` link per tag, lists matching projects
  in search (project-tasks excluded from Today/Archived results). **Use project** fills/appends the add form's Project field.
- `addTask` takes a `project` field value (`parseProjectInput`), merged with `+tags` in the raw text.
- Search Today section no longer uses `CSS.escape` (missing in JSDOM).
- ✅ Uncategorized time: see v1.33.0.

### ✅ Multiple projects per task & default project due date (v1.30.0)

- Tasks store `projects: string[]`; `lineToTask`, `addTask`/`addTasks` parse every whitespace-delimited `+tag`
  (`extractProjects` in `utils/projects.js`). Legacy `project` strings are read via `taskProjects()` (no DB migration).
- `taskToLine` writes every tag; task lists/search show and match all tags; task detail Project field accepts `+a +b`.
- `buildProjects` counts a task in each of its projects; a dedicated task's first other tag is its parent.
- Project due falls back to the day after the project was first entered (stored `created` or earliest task `creationDate`).
- ✅ The legacy IndexedDB `project` index was replaced in DB v11 (v1.32.0).

### ✅ Project creation & projects page tidy-up (v1.28.0)

- New IndexedDB `projects` store (DB v10, `projectsDb` module in `timesheetDb.js`): `putProject`, `getAllProjects`, `deleteProject`.
- `addProject` handler in `app-context.js`: stores `{ tag, due, parent, created }`; creates a dedicated task (exid = tag)
  only when a description is given and no task with that exid exists.
- `buildProjects(..., stored)` merges stored projects (fallback `due`/`parent`, `created` counts as activity so new
  undated projects show in the current window). `flattenProjects` / `projectOptions` feed datalists.
- Projects page: "New project" form; project cards use the task list's chevron drill-down link (name is plain text);
  months sit in one `.projects__timeline` with a continuous rail.
- Task detail Project field has a datalist (project tags, then other task exids).
- Superseded in v1.32.0: the `projects` store was folded into project-tasks (DB v11).

### ✅ Projects view (v1.26.0)

- v1.27.0: projects carry `lastEntry` (latest time entry across tasks/children); undated projects are listed
  only when it falls in the current window (no entries → hidden).
- v1.26.1: undated projects collapse into a `<details>` "No due date (n)" summary (closed by default).

- New **Projects** nav tab (`#projects`, `projects/projects-page.js`) and drill-down (`#project/<tag>`, `projects/project-detail.js`).
- Derivation is pure in `utils/projects.js` (`buildProjects`, `groupProjectsByMonth`, `findProject`): name = tag without
  dashes/underscores; progress = completed/total task count; estimate = Σ `taskEstimate()`; hours = all-time tracked;
  due = dedicated task `due:` else latest task/child due. Dedicated task = task whose exid equals the tag; its `+parent`
  nests the project (cycle-safe). Timeline lists top-level projects only, children inside the card.
- `loadProjects` handler in `app-context.js` reads all non-deleted tasks (incl. archived) + their entries; `projects` /
  `projectsOffset` signals. Window = 7 months (now ±3), paged a window at a time.
- Possible follow-ups: let task detail edit archived tasks so every project task can link to it; show a project's
  dedicated-task description; filter projects by client.

### ✅ Fill a gap by tapping it (v1.25.0)

- `dayRibbon()` now returns a `gaps` array (`MIN_GAP_MS` = 3 minutes; overlapping or contained entries make no gap).
- Gaps are tappable in two places: a transparent button in the ribbon hole, and the `"45m gap"` row in the entry
  list (now a `<button>`). Both open `<gap-menu>` (`timeline/gap-menu.js`), a filterable list of today's tasks
  (most time logged first) then recently used ones.
- Choosing a task emits `fillGap`; `handleFillGap` in `app-context.js` creates one entry covering the gap exactly —
  deliberately skipping `timeSnapThreshold`, since the bounds come from the neighbouring entries.
- Possible follow-up: fill part of a gap, or offer "extend previous entry" as a one-tap option.

### ✅ Compact timeline with sticky day ribbon (v1.23.0)

- Entries are `<details>` rows: summary `start–end duration exid description`, expand to edit; open state survives re-renders.
- Sticky ribbon (`utils/dayRibbon.js`) lays entries across the day in whole hours, coloured per exid, gaps hatched;
  tapping a segment opens and scrolls to the entry. Historical days get a non-interactive ribbon.
  Gaps became tappable in v1.25.0.
- Replaces duration-proportional entry heights. Possible follow-up: show the running entry live on the ribbon.

### ✅ Tasks archived today are searchable (v1.22.1)

Archiving bumped `lastModified` to today, so `searchArchivedTasks` hid it. Archived tasks now always match search, except exid-only tasks (no description/project/context/client).

### ✅ Open todo.txt tasks always show today (v1.22.0)

- Every open (not completed/deleted/archived) task in a linked todo.txt is listed today on each sync, however long
  since it was last worked on (`_includeFileTasks` in `app-context.js`). Touches `lastModified` so it stays on reload.
- Replaces the v1.18.0 rollover guard for open todo.txt lines; remove a line from todo.txt to drop the task.
- Shares `_addOpenTasksToToday` with carry-over. `t:` scheduling added in v1.39.0.

### ✅ Carry-over keeps tasks for 3 worked days (v1.21.1)

- Previously a carried task not worked on that day dropped off the next. Now unfinished tasks carry over while they
  have entries in the last `CARRY_OVER_DAYS` (3) days with entries, so empty days (weekends/leave) don't count.

### ✅ Carry over yesterday's unfinished tasks (v1.21.0)

- On load and day rollover, `app-context.js` `_carryOverPreviousDayTasks` lists tasks with entries on the most recent
  previous day with entries (`getPreviousDayWithEntries`, so weekends/gaps are skipped), excluding complete/archived.
- Touches `lastModified` so they stay on reload and are written to todo.txt like any listed task.
- Possible follow-up: settings toggle to disable; todo.txt `t:` start date added in v1.39.0.

### ✅ Remaining estimate at the bottom of the task list (v1.20.0)

- Total now shows estimate remaining: per task `max(0, estimate − (today + previous days))` (`remainingEstimate` in `utils/estimate.js`).
- `app-context.js` loads `taskPastTotals` for every listed task (was only the timed task); refreshes all on day rollover.
- Updates when a timer stops (running time not counted live).

### ✅ Estimate total at the bottom of the task list (v1.19.0)

- Sums all listed tasks' estimates (default 0.8h if blank) beside the duration total.

### ✅ Smarter todo.txt sync: external edits picked up, no clobbering (v1.18.0)

**Problems:** inbound sync only ran on load/tab visibility, so edits in a side-by-side editor never
showed up. Outbound wrote only today's in-memory tasks, so a refresh (or any change) erased every
other line in todo.txt, and the idle write could race ahead of the inbound read.

**Fix (`syncEngine.js`, `app-context.js` `syncFiles`):**
- Each file's last-synced content is stored as a base (`fileHandles.base`). One serialised sync
  does a three-way merge: only lines that differ from the base are applied (file wins for text
  fields), lines removed since the base archive the task, unknown lines become tasks (exid assigned).
- Files are then rendered from lines already in them (kept in order, refreshed from the app copy)
  plus today's tasks; archived/deleted tasks drop out, lines the app doesn't know are kept verbatim.
- Writes are skipped if unchanged and aborted (then re-synced) if the file changed since it was read.
- Triggers: load, `persistState`, visibility, window focus, 5s `lastModified` poll while visible.
- Background syncs only query permission; `file-sync-menu` shows **Allow access** to re-grant.
- Rollover guard kept: edits to tasks outside today's view update the DB with timestamps preserved
  (superseded in v1.22.0: open todo.txt tasks are now always listed today).
- Without done.txt linked, completed tasks stay in todo.txt as `x` lines.
- Possible follow-up: use `FileSystemObserver` instead of polling once it ships unflagged.

### ✅ Task detail: play/pause and % of estimate taken (v1.17.0)

- Play/pause button in the task detail header emits `startTask`/`stopTask`; toggles with `newEntry`.
- `% taken` output beside the estimate input: (past days + today + running) / estimate (default 0.8h if blank),
  live via `timeLoop`, recalculated on estimate input; `data-over` when > 100%.

### ✅ Slide transition between task list and task detail (v1.16.0)

- `hash-router.js` tracks route depth (`#tasks` = 0, `#task/X` = 1): deeper slides forward (from right),
  shallower slides back (from left). Same-level tab switches stay instant.
- Uses the View Transitions API when available; otherwise CSS keyframes slide the incoming page only.
- Skipped under `prefers-reduced-motion`. Footer has its own transition layer so pages slide beneath it.

### ✅ Task detail / edit screen (v1.15.0)

- Chevron link (`<a name="details" href="#task/<exid>">`) is the right-most task action; always visible
  (other actions stay hover-revealed). On narrow screens actions wrap to their own row.
- New `tasks/task-detail.js` (`<task-detail>`) in a `#task` section edits description, project, context,
  client, priority, due, estimate. Emits `updateTask` → `handleUpdateTask` in `app-context.js`.
- `hash-router.js` resolves sub-routes (`#task/X` → section `#task`); unknown hashes fall back to default.
- Possible follow-ups: rename exid (needs entry re-keying), edit archived tasks from search results.

### ✅ Stats page: average hours per day (v1.29.0)

- Totals table gains an "Avg / Day" column for week and month (e.g. `8.5 h/day`).
- Average = workday hours / workdays with logged time (days off don't drag it down).
- `weeklyStats`/`monthlyStats` carry `averageHoursPerDay` and `daysWorked`; tests in `tests/average-hours.test.js`.

### ✅ Stats page: 12-month trend chart (v1.24.0)

- New `monthlyTrend` signal (built in `handleLoadStats` via `buildMonthlyTrend`): tasks completed,
  estimates met and % met for each of the last 12 months, always ending at the current month.
- New `components/trend-chart.js`: bars = tasks completed, dashed line = monthly tasks goal,
  green line = % estimates met (right axis). Months with no completed tasks leave a gap in the line.
- Integration tests: `tests/monthly-trend.test.js`.
- Possible follow-up: grey line for average of previous months on the daily charts.

### ✅ Task estimates (v1.14.0)

- `estimate:` add-on (hours) is now stored on tasks (was parsed then dropped by `handleAddTask`/`handleAddTasks`).
- **More info** gets an estimate field; implicit default 0.8h (`utils/estimate.js`), not written to todo.txt.
- Status bar (`current-task.js`) shows all-time task hours vs estimate, live. Previous-day hours come from
  new `taskPastTotals` signal, loaded via new `db.getEntriesByTasks(exids)` when the timed task changes.
- Stats: "Estimates Met" row (week/month) + daily % met chart.
- ~~Possible follow-up: inline edit of estimate on existing tasks~~ — done via task detail screen (v1.15.0).

### ✅ Stats page: previous week/month navigation (v1.13.0)

The status page's Totals/Goals/charts previously only showed the current week and
current month. Added independent Prev/Next navigation for each:
- `handleLoadStats({ weekOffset, monthOffset })` in `app-context.js` now accepts
  navigation offsets (`0` = current, negative = past periods) and fetches weekly and
  monthly data via independent DB range queries, fixing a latent bug where weekly
  totals were derived by filtering the month's data (only worked because the current
  week always fell inside the current month).
- `weeklyStats`/`monthlyStats` now carry `weekOffset`/`monthOffset`,
  `isCurrentWeek`/`isCurrentMonth`, and human-readable `weekLabel`/`monthLabel`.
- Daily charts show the full month when viewing a past month, instead of "up to today".
- "Next" is disabled at the current period; re-entering `#stats` resets to current.
- 5 new unit tests covering offset navigation and independence between week/month.

### ✅ Clicking in-progress task completes it but icon stays "play" (fixed in v1.13.1)

**Root cause:** `handleTaskComplete` in `app-context.js` set `complete` but left `status` as
`in-progress`. On re-render `task-list.js` sets the `task-status` `status` attribute from
`status` first, so the stale in-progress icon came back while the task was complete.

**Fix:** `handleTaskComplete` now sets `status` to `complete` / `not-started` alongside `complete`.
Covered by `tests/complete-in-progress-status.test.js`.

### ✅ Auto-set status to In Progress when timer starts (v1.12.0)

When the user starts time tracking on a task, the task status is automatically set to "In Progress" — unless the task is already "Complete", in which case the status is left unchanged. This applies to tasks in any non-terminal state: not-started, on-hold, or already in-progress. The `currentTask` signal is also updated to reflect the new status immediately.

### ✅ Task input search/filter (v1.10.0)

The main task input bar now doubles as a live search. Typing filters the task list into three sections:
- **Today** — matches in today's task list (interact normally)
- **Archived** — matches in historical/archived tasks, with "+ Add to today" to restore them
- **Create** — always-visible option to create the typed text as a new task

Escape clears the filter; `×` button clears inline. Batch input mode (Ctrl+Enter / paste) bypasses the filter. Filter resets on navigation away from Tasks.

### ✅ Lazy-load historical data — "Load previous day" (v1.8.0)

Implemented Option A from `docs/lazy-load-design-options.md`:
- Added "Load previous day" button to both Tasks and Timeline pages
- Historical data loads one day at a time from IndexedDB on button press
- Each day renders as a read-only section with date header and totals
- Skips empty days automatically; disables when no more history exists
- New IndexedDB queries: `getEntriesByDay`, `getPreviousDayWithEntries`, `getTasksByExids`
- 12 new unit tests covering all new DB queries

---

## Bug Fixes Applied

### ✅ Blank/timestamp-only tasks pollute autocomplete (fixed in v1.7.1)

**Root cause:** Three code paths in `app-context.js` created task objects without proper validation:
1. `handleNewEntry()` created tasks even when the task input was empty, and never set a `description` field.
2. `handleChangedEntry()` created stub tasks with only `{ exid, lastModified }` — missing `id` and `description`.
3. `handleAddTask()` fell back to `Date.now()` as the exid when no `#exid` was provided, producing entries like `#1772846833100` with no description.

These incomplete tasks were persisted to IndexedDB and appeared in both the timeline and task-list autocomplete dropdowns as meaningless timestamp IDs.

**Fix:**
- Added empty-string guards in `handleNewEntry()` and `handleChangedEntry()` to prevent creating tasks with blank names.
- Added `description` field to task objects created in both handlers.
- Added startup cleanup in `initialize()` that removes timestamp-only tasks from the DB (or adds a description if they have real time entries).
- Added datalist filters in both `timeline/timesheet.js` and `tasks/task-list.js` to skip blank tasks from rendering.

### ✅ On Hold status freezes page (fixed in v1.6.3)

**Root cause:** `task-status.js` `connectedCallback()` registered ~10 event listeners (on dialog
buttons, the label, and the shadow checkbox) every time it ran, but `disconnectedCallback()` only
removed 2 of them. In `task-list.js`, `renderTasks()` calls `elTotals.append(item)` for every task
on every render, which moves existing DOM elements and triggers `disconnectedCallback` →
`connectedCallback` cycles. Over normal usage, duplicate event listeners accumulated. When the user
clicked a status option (e.g. "On Hold"), every duplicate click handler fired, each dispatching a
`taskStatusChange` event and triggering a full state update + re-render cycle, causing an
exponentially growing cascade that froze the page.

**Fix (task-status.js):** Added a `_listenersReady` guard flag so event listeners are registered
only once in the component's lifetime. Subsequent `connectedCallback` calls (from DOM moves) still
re-initialize visual state from the `status` attribute but skip listener registration entirely.

### ✅ File sync bypasses daily rollover (fixed in v1.6.2, superseded by v1.18.0 three-way merge)

---

## Context

The timesheet PWA manages tasks in IndexedDB but has no way to sync with external files. Users want to maintain a local `todo.txt` and `done.txt` (the [todo.txt standard](https://github.com/todotxt/todo.txt)) so tasks are editable from any text editor. The File System Access API (`showOpenFilePicker`, `FileSystemFileHandle.createWritable`) works on GitHub Pages — it only needs HTTPS (no special COOP/COEP headers). Browser support is Chromium-only (Chrome, Edge).

**Sync behaviour:** Two-way, on every change — but **only when the app is idle**. Syncs are scheduled via `requestIdleCallback` so they never block user interaction, and run on load, every change, tab refocus, window focus and a 5s file-timestamp poll (see v1.18.0 above).

**Format:** The app's existing `#exid description +project client:name` format is valid todo.txt (everything after optional priority/date is free-form description). Completed tasks get the standard `x YYYY-MM-DD` prefix and live in `done.txt`.

---

## UX Research: File Picker Placement

**Constraint:** Linking files is a one-time setup action. It must not compete with the primary actions (editing tasks and time entries).

**Decision: Reuse the `...` popup menu pattern from the Original branch.** The Original branch already has a `<details class="popup-menu"><summary>...</summary>` inside the footer nav with links to Archive, Settings, and Sync. We bring this pattern to main — but only with the file sync items (no Archive/Settings/Sync pages since those were removed in the Overhaul). The `...` trigger is minimal, familiar, and already has full CSS support via `.popup-menu`, `.popup-menu__body`.

The menu contains:
- "Link todo.txt" / file name + "Unlink" toggle
- "Link done.txt" / file name + "Unlink" toggle

This sits in the nav alongside Tasks, Timeline, and current-task — visually lightweight, doesn't compete with main actions.

---

## Files to Create

### 1. `todoTxtFormat.js` — Format conversion (pure functions)

- `taskToLine(task)` — converts task object → todo.txt line
  - Incomplete: `#exid description +project client:name`
  - Complete: `x 2026-02-08 #exid description +project client:name`
- `lineToTask(line)` — parses a line back into `{ exid, description, projects, client, complete }`
  - Detects `x YYYY-MM-DD` prefix for completion
  - Reuses `extract()` from [utils/extract.js](utils/extract.js) for `#exid`, `+project`, `client:` parsing
- `tasksToTodoTxt(tasks)` — filters incomplete → maps `taskToLine` → joins with `\n`
- `tasksToDoneTxt(tasks)` — filters complete → maps `taskToLine` → joins with `\n`
- `parseTodoTxt(text)` — splits on `\n` → filters blanks → maps `lineToTask`

### 2. `fileSync.js` — File System Access API wrapper

- `pickFile(description)` — calls `showOpenFilePicker({ types: [{ description, accept: { 'text/plain': ['.txt'] } }] })`
- `readFile(handle)` — `handle.getFile()` then `.text()`
- `writeFile(handle, content)` — `handle.createWritable()` → `.write(content)` → `.close()`
- `verifyPermission(handle)` — `queryPermission({ mode: 'readwrite' })`, if not `'granted'` then `requestPermission()`
- `storeHandle(key, handle, fileName)` — persists to IndexedDB `fileHandles` store
- `retrieveHandle(key)` — loads from IndexedDB
- `removeHandle(key)` — deletes from IndexedDB
- Feature detection: check `window.showOpenFilePicker` exists

### 3. `syncEngine.js` — Two-way merge logic

- `syncOutbound(tasks, db)` — retrieves handles from DB, verifies permission, writes `tasksToTodoTxt` → todo.txt, `tasksToDoneTxt` → done.txt. **Scheduled via `requestIdleCallback`** so writes never block the UI. Coalesces rapid edits automatically (each idle callback cancels any pending previous one).
- `syncInbound(appTasks, db)` — reads both files, parses, merges with app tasks. Returns merged array or `null` if no files linked.
- `mergeTasks(appTasks, fileTasks)` — merge by `exid` key:
  - Task in file only → add to app (new from external editor)
  - Task in both → file wins for text fields (description, project, client, complete); app wins for time-tracking fields (total, mostRecentEntry, entries)
  - Task in app only → keep (not deleted just because absent from file — avoids accidental data loss)
- Handles permission denial gracefully (silent no-op, shows status in menu)

### 4. `file-sync-menu.js` — Custom element for the popup menu

- Renders inside the `...` popup menu (`.popup-menu__body`)
- On connect: queries IndexedDB for existing handles, shows linked file names
- Unlinked state: "Link todo.txt" / "Link done.txt" buttons
- Linked state: file name + "Unlink" button for each
- On "Link" click: calls `pickFile()`, stores handle, triggers initial sync
- On "Unlink" click: removes handle from IndexedDB
- If `showOpenFilePicker` is unavailable: shows "Not supported in this browser"
- If permission denied on re-visit: shows "Permission needed — click to re-grant"

### 5. `e2e/file-sync-format.spec.js` — Format conversion tests

### 6. `e2e/file-sync-merge.spec.js` — Merge logic tests

### 7. `e2e/file-sync-menu.spec.js` — Menu UI tests

---

## Files to Modify

### 8. [timesheetDb.js](timesheetDb.js) — Add fileHandles store

- Bump `version` from `5` to `6` (line 68)
- Add new `fileHandlesDb` module via `TimesheetDB.modules.push()`:
  - `upgrade()`: create `fileHandles` object store with `keyPath: 'key'` (only if not exists)
  - `init()`: expose `putFileHandle(key, handle, fileName)`, `getFileHandle(key)`, `deleteFileHandle(key)`
- `FileSystemFileHandle` is structured-clonable, so it stores directly in IndexedDB

### 9. [app-context.js](app-context.js) — Hook sync into state lifecycle

- Import `syncOutbound` and `syncInbound` from `syncEngine.js`
- In `persistState()` (line 500): after `store.write()`, schedule `syncOutbound(this.tasks.value)` via `requestIdleCallback` (cancel any previously pending idle callback to coalesce rapid changes)
- In `connectedCallback()` (line 115): add `visibilitychange` listener that schedules `syncInbound()` via `requestIdleCallback` when tab regains focus, merges result into `this.tasks`
- In `initialize()`: after loading state, schedule `syncInbound()` via `requestIdleCallback` for initial file read (app renders first, syncs when idle)

### 10. [index.html](index.html) — Add `...` popup menu to footer nav

Add a new `<li>` to the nav `<ul>` (after the Timeline link, before current-task), reusing the exact popup menu pattern from the Original branch:
```html
<li>
  <details class="popup-menu">
    <summary>...</summary>
    <div class="popup-menu__body">
      <file-sync-menu></file-sync-menu>
    </div>
  </details>
</li>
```
The app icon `<h1>` stays unchanged as a decorative element.

### 11. [script.js](script.js) — Import new component, bump version

- Add `import "./file-sync-menu.js";`
- Bump `APP_VERSION` from `"1.4.0"` to `"1.5.0"`

### 12. [serviceWorker.js](serviceWorker.js) — Cache new files

Add to assets array:
```
"./todoTxtFormat.js",
"./fileSync.js",
"./syncEngine.js",
"./file-sync-menu.js",
```

### 13. [style.css](style.css) — Menu component styles

```css
file-sync-menu {
  display: block;
  white-space: nowrap;
  font-size: 0.85rem;
}
file-sync-menu button {
  font-size: 0.85rem;
}
```

### 14. [e2e/helpers.js](e2e/helpers.js) — Test helpers

- Update `seedIndexedDB` to use DB version 6
- Add `seedFileHandle(page, key, fileName)` helper for menu UI tests

---

## Tests

### Format conversion (`e2e/file-sync-format.spec.js`)

Run in-browser via `page.evaluate()` importing `todoTxtFormat.js`:

- [ ] `taskToLine` — incomplete task with all fields
- [ ] `taskToLine` — incomplete task with missing optional fields (no project, no client)
- [ ] `taskToLine` — completed task includes `x YYYY-MM-DD` prefix
- [ ] `lineToTask` — parses line with `#exid`, `+project`, `client:name`
- [ ] `lineToTask` — parses line with only description (no tags)
- [ ] `lineToTask` — parses completed line (`x 2026-02-08 ...`)
- [ ] `tasksToTodoTxt` — filters out completed tasks, joins with newlines
- [ ] `tasksToDoneTxt` — filters out incomplete tasks, joins with newlines
- [ ] `parseTodoTxt` — handles empty lines and whitespace
- [ ] Round-trip: `lineToTask(taskToLine(task))` preserves all fields

### Merge logic (`e2e/file-sync-merge.spec.js`)

Run in-browser via `page.evaluate()` importing `syncEngine.js`:

- [ ] New task in file only → added to app
- [ ] Task in both, file has updated description → description updated in app
- [ ] Task in both, file marks complete → app task marked complete
- [ ] Task in app only (not in file) → preserved (no data loss)
- [ ] Completed task in done.txt → imported as complete
- [ ] Task moved from todo.txt to done.txt → app task updated to complete
- [ ] App time-tracking fields (total, mostRecentEntry) preserved after merge
- [ ] Empty file → no tasks added, existing app tasks preserved

### Menu UI (`e2e/file-sync-menu.spec.js`)

- [ ] Popup menu opens when clicking footer app icon
- [ ] "Link todo.txt" and "Link done.txt" buttons visible
- [ ] After seeding `fileHandles` store: shows linked file name and "Unlink" button
- [ ] Menu hidden/disabled message when `showOpenFilePicker` not available (test via `page.evaluate` to delete the API)

---

## Bug-Fixing Strategy

1. Run `pnpm test` after each implementation phase (not just at the end)
2. **Format tests fail:** Fix `todoTxtFormat.js` pure functions first — these have no dependencies
3. **Merge tests fail:** Fix `syncEngine.js` — check `exid` key matching and field priority logic
4. **Menu UI tests fail:** Check DOM structure matches selectors, verify `seedFileHandle` helper writes correct DB version
5. **Existing tests fail (regression):** Most likely cause is the DB version bump (5→6). Fix by updating `seedIndexedDB` in helpers.js to open version 6. Second likely cause: the footer HTML change breaking navigation tests — verify `hash-nav` selectors still match
6. Run full suite after all phases to confirm no regressions

---

## Git Commit

After all tests pass:

```
git add todoTxtFormat.js fileSync.js syncEngine.js file-sync-menu.js \
       timesheetDb.js app-context.js index.html script.js serviceWorker.js style.css \
       e2e/file-sync-format.spec.js e2e/file-sync-merge.spec.js e2e/file-sync-menu.spec.js \
       e2e/helpers.js
```

```
Implement two-way todo.txt file sync via File System Access API

Adds file picker menu (footer icon popup) to link local todo.txt and
done.txt files. Syncs outbound on every state change, inbound on tab
focus. Uses exid-based merge with file-wins for text, app-wins for
time-tracking fields. IndexedDB stores file handles for persistence.

Co-Authored-By: Claude Opus 4.6 <noreply@anthropic.com>
```

---

## Implementation Order

1. `todoTxtFormat.js` + format tests → run tests
2. `fileHandlesDb` module in `timesheetDb.js` → run tests (check no regressions)
3. `fileSync.js` (API wrapper)
4. `syncEngine.js` + merge tests → run tests
5. `file-sync-menu.js` + `index.html` + `style.css` changes + menu tests → run tests
6. `app-context.js` + `script.js` + `serviceWorker.js` integration → run full suite
7. Git commit
