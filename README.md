# timesheet
A simple time tracking app

[Demo](https://peter-sharp.github.io/timesheet)

For detailed requirements and implementation tasks, see [REQUIREMENTS.md](./REQUIREMENTS.md)

## Features

- **Tasks** — Track tasks with priorities, statuses, and time entries. Unfinished tasks carry over to today's list automatically while they have time logged in the last 3 days you worked (days with no entries don't count). Open tasks in a linked todo.txt always show on today's list, unless scheduled for a later day (`t:YYYY-MM-DD`)
- **Timeline** — Entry task fields suggest today's tasks, then recent ones, then project-tasks (typing another task's ID moves an entry); compact one-line entries (`start–end duration exid description`) that expand to edit; a sticky day ribbon shows how the day was spent, coloured per task — tap a segment to open its entry; tap a gap (in the ribbon or the "45m gap" row) to pick a task and fill it with one entry; lazy-load historical days (each with its own ribbon)
- **Stats** — Weekly and monthly hours/task-completion summaries, plus running average hours per day worked (e.g. `8.5 h/day`) with goal tracking and daily trend charts (incl. % of completed tasks meeting their estimate); navigate to previous weeks/months with Prev/Next controls; a 12-month trend chart shows tasks completed per month vs goal and % of estimates met
- **Projects** — Mobile-first timeline of `+project` tags grouped by due month, 3 months either side of today (Earlier/Later pages beyond; undated projects collapsed into an expandable "No due date (n)" summary, showing only those whose last time entry falls in the window shown). Each project shows progress (completed/total tasks), time spent vs summed estimates and its due date (latest task due date; with none, the day after the project was first entered into the app). A task can belong to several projects (`+site +mobile`) and counts towards each. A project's data lives in its **project-task**: a task carrying `project:<tag>`, which marks it as a project-task and names the tag it owns; its `#exid` can be anything (e.g. `#T42 some webapp project +client due:2027-01-01 project:webapp-2026`, referenced by `some task +webapp-2026`). It holds the description, its `due:` overrides the derived due date, and its first other `+tag` nests it under a parent project (children roll up into the parent's totals); a project-task with no member tasks is still a project. A task whose exid merely matches a `+tag` stays a plain task. If several tasks claim the same tag, the one whose exid equals the tag wins, else the oldest; the others are ordinary tasks. Tap a project's chevron for its detail page (stats, sub-projects, tasks, **Edit project task**). The detail page edits the project's **Name** (renaming retags every task, archived ones included, and sub-projects; a name already in use is refused) and **Due** date (a project with no project-task gets one). **Delete project** (after a confirm) removes the `+tag` from every task — tasks and their time stay, sub-projects move to the top level — and soft-deletes the project-task (its logged time is kept). Its tasks list has a status checkbox per task, links every task (archived included) to its edit screen, and one field to add or link tasks: it suggests existing open tasks (no project first, then other projects' tasks); picking one, or typing an existing task's exact description, links it, anything else adds a new task to the project. Time logged on the project-task itself is **uncategorized**: the project's time spent shows it split out (e.g. `6h (1.5h uncategorized)`, rolled up from sub-projects) and the detail page lists those entries under **Uncategorized time**, each with a **Move to task** picker that moves the whole entry to a member task (project totals don't change). **Start project timer** on the detail page logs time to the project-task (it joins today's list while timing). Month sections share one continuous timeline rail. **New project** form (top of the page) always creates the project-task (description defaults to the name) with optional due date and parent; the task already owning the tag (or else a task whose exid is the tag) is updated instead
- **Settings** — Customize theme color, snow effect, focus interval, time snap, and weekly/monthly goals
- **File Sync** — Two-way sync with todo.txt / done.txt via File System Access API. Edits made in another editor are picked up within seconds (window focus + 5s polling) and merged line-by-line against the last-synced copy, so app writes never overwrite them. Deleting a line archives the task; lines typed without a `#exid` get one. A status line in the footer shows the last sync (counts of tasks added/updated/removed), explains lines it couldn't apply (e.g. an edit to a task deleted in the app, a duplicate `#exid`, a `project:<tag>` another task already owns) and shows **Allow access** when the browser has dropped file permission after a reload. Several open tabs/windows of the app stay in step: when one saves, the others reload, so a stale tab can't write old tasks back over todo.txt edits.

## Architecture Overview

*For detailed requirements and current tasks, see [REQUIREMENTS.md](./REQUIREMENTS.md)*

This timesheet application uses a modern architecture with Vanilla JavaScript signals and IndexedDB for persistent storage.

### Storage Architecture

The app uses a **multi-adapter storage system**:

- **IndexedDB**: Primary persistent storage for ALL tasks and time entries (current and historical)
- **localStorage**: UI state only (settings, current task, new entry, clients, version)
- **sessionStorage**: Deletion tracking for the current session

### Task Status

Tasks support four statuses selectable via the checkbox:
- **Not started** — empty checkbox (default)
- **In progress** — blue box with a play icon
- **On hold** — orange box with pause bars
- **Complete** — green box with a checkmark

To change status: **long press** (hold 500 ms) or **right-click** the checkbox to open the status picker dialog. A regular click still toggles between *Not started* and *Complete*.

### Key Features

#### Snow While Tracking
- Slow snow drifts behind the page while a timer runs; switch it off in **Settings → Snow while tracking time** (also off when reduced motion is preferred)

#### Project Tasks in the Task List
- A project-task (owning a tag via `project:<tag>`) is hidden from the task list; it stays visible only while its timer is running
- Each `+project` label on a task row is a link to that project's page (one link per tag)
- Searching from the task input lists matching projects (by tag, name or project-task description) in a **Projects** section; **Use project** fills the add form's Project field (choosing another appends it) without adding or timing the project-task
- While searching, filled-in **More info** fields narrow the task results (dates and estimate match exactly, the rest partly); **+ Create** saves them with the new task, same as **Add**
- The add form's **More info → project** field suggests known projects and accepts `+a +b` (plain text = one project); its tags are added to any `+tags` typed in the task text

#### Task Archiving
- Tasks can be **archived** to remove them from today's active list without deleting them
- Archived tasks remain in the database and appear in the add-task autocomplete
- Archived tasks are searchable from the task input immediately, even if archived today (exid-only tasks are skipped as they're usually accidental)
- Re-adding an archived task by name automatically unarchives it and restores it to today's list
- Archiving stops any active timer on the task

#### Editing Tasks
- Each task row ends with a chevron (›), always the right-most icon; it opens the **Edit task** screen (`#task/<id>`)
- Tasks off today's list (e.g. project-tasks, archived tasks opened from a project page) can be edited too; ones not held in memory are loaded on demand, and saving writes them straight to IndexedDB
- Edit description, project (several as `+a +b`; suggestions: known project tags), context, client, priority, scheduled date, due date and estimate; **Back**, **Cancel** and **Save** return to the page it was opened from (the task list, or e.g. a project page)
- The edit screen slides in from the right and slides back out on return (off when reduced motion is preferred)
- Blank fields clear the property; the task ID is read-only
- Play/pause button next to the task ID starts/stops timing the task without leaving the screen
- Next to the estimate field, shows the % of the estimate taken so far (all-time hours incl. a running timer; recalculates as you type; highlighted over 100%)

#### Scheduling Tasks
- Give a task a start date with the todo.txt threshold add-on `t:2026-12-22` (e.g. `Write report t:2026-12-22`), the **More info → scheduled** date picker when adding, or the **Scheduled** date on the Edit task screen
- **More info → due** and the Edit task screen's **Due** field are date pickers too (a due date that isn't `YYYY-MM-DD`, e.g. typed in todo.txt, is shown as plain text so saving keeps it)
- Until that day the task stays off today's list and shows under **Upcoming** (collapsed above today's tasks, grouped by day, furthest first); other todo.txt apps that support `t:` hide it too
- From its date on it is listed today and carries over every day until completed, so one task can be worked across several days
- Starting an upcoming task (▶ in Upcoming) starts it today: its scheduled date moves to today. Clearing the date brings it back to today's list
- `due:` stays the deadline; `t:` is only the start

#### Task Estimates
- Add an estimate (hours) with the todo.txt add-on `estimate:0.4`, or via the **More info → estimate** field
- Tasks without an estimate use an implicit default of **0.8h** (not written to todo.txt)
- The bottom of the task list shows the **remaining** estimate of all listed tasks (each task's estimate minus its all-time hours, floored at 0)
- The status bar shows the timed task's **all-time** hours vs its estimate (e.g. `1.20h / 0.80h (+0.40h over)`), updating live while recording
- A completed task "meets" its estimate when its all-time hours ≤ estimate; Stats shows the week/month rate and a daily % chart

#### Historical Data Browsing
- Both the **Tasks** and **Timeline** pages include a "Load previous day" button below today's content
- Each button press fetches one day of historical data from IndexedDB and displays it as a read-only dated section
- Historical sections show entries/tasks grouped by day with totals, visually dimmed to distinguish from today
- The button automatically finds the next day with data (skipping empty days) and disables when no more history exists
- Zero impact on initial load time — historical data is fetched only on demand

#### IndexedDB Implementation
- **All tasks and entries** are stored in IndexedDB with soft delete functionality
- Soft deletes use a `deleted` flag to preserve data and allow restoration
- Daily loading optimizes performance by only loading today's modified items
- Full history is preserved and accessible through the archive browser and historical day browsing
- Modular plugin architecture for database schema management

#### Data Indexes
- Tasks are indexed by: `exid` (unique), `client`, `projects` (multiEntry), `lastModified`, `deleted`
- Task project tags are stored as a `projects` array (`taskProjects()` in `utils/projects.js` still reads any legacy single `project` string)
- Entries are indexed by: `id` (unique), `task`, `start`, `lastModified`, `deleted`
- Projects have no store of their own: a project-task carries `metadata.project = '<tag>'` (written to todo.txt as `project:<tag>`)
- Indexes enable efficient queries for today's items, searches, and pagination

#### Signal-Based Reactivity
- Vanilla JS signals drive UI updates throughout the application
- Context signals in `app-context.js` provide reactive state management
- Components subscribe to signals for automatic re-rendering on data changes

### Migration History

The application migrated from localStorage to IndexedDB in database versions 2 and 3:
- **Version 2**: Migrated archived tasks from `localStorage.timesheet.archivedTasks` to IndexedDB
- **Version 3**: Migrated archived entries from `localStorage.timesheet.archive` to IndexedDB
- **Version 6**: All tasks and entries live in IndexedDB with soft delete support
- **Version 10**: `projects` store for projects created from the projects page
- **Current (Version 11)**: Projects folded into project-tasks — each stored project and each implicit project-task (exid matching a `+tag`) gets `project:<its exid>` (stored due/parent fill blanks; stored-only projects get a new task), legacy `project` strings become `projects` arrays, the `project` index is replaced by a multiEntry `projects` index and the `projects` store is deleted

There is no longer a separate "archive" storage - all data resides in IndexedDB, and the archive browser provides filtered views of historical data.

## Running Tests

To serve the test runner (avoiding CORS issues), run:
```
pnpm run serve-tests
```
Then navigate to `http://localhost:3000/tests/index.html` to view and run the tests.
