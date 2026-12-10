import { ContextRequestEvent } from '../utils/Context.js';
import { effect } from '../utils/Signal.js';
import '../components/graph-chart.js';
import '../components/trend-chart.js';

const template = document.createElement('template');
template.innerHTML = /*html*/`
<div class="stack">
    <section>
        <h3 class="h5">Totals</h3>
        <div class="stats-nav">
            <div class="stats-nav-group">
                <button type="button" data-style="subtle" data-action="prev-week" aria-label="Previous week">‹</button>
                <span data-label="weekRangeLabel">This Week</span>
                <button type="button" data-style="subtle" data-action="next-week" aria-label="Next week" disabled>›</button>
            </div>
            <div class="stats-nav-group">
                <button type="button" data-style="subtle" data-action="prev-month" aria-label="Previous month">‹</button>
                <span data-label="monthRangeLabel">This Month</span>
                <button type="button" data-style="subtle" data-action="next-month" aria-label="Next month" disabled>›</button>
            </div>
        </div>
        <table class="stats-table">
            <thead>
                <tr>
                    <th></th>
                    <th>Hours</th>
                    <th>Avg / Day</th>
                    <th>Tasks Completed</th>
                </tr>
            </thead>
            <tbody>
                <tr>
                    <th>This Week</th>
                    <td><output name="weeklyHours">—</output></td>
                    <td><output name="weeklyAvgHours">—</output></td>
                    <td><output name="weeklyTasks">—</output></td>
                </tr>
                <tr>
                    <th>This Month</th>
                    <td><output name="monthlyHours">—</output></td>
                    <td><output name="monthlyAvgHours">—</output></td>
                    <td><output name="monthlyTasks">—</output></td>
                </tr>
                <tr>
                    <th>Estimates Met</th>
                    <td colspan="3">
                        Week <output name="weeklyEstimatesMet">—</output> ·
                        Month <output name="monthlyEstimatesMet">—</output>
                    </td>
                </tr>
                <tr>
                    <th>Gaps (Month)</th>
                    <td><output name="monthlyGapHours">—</output></td>
                    <td>—</td>
                    <td>—</td>
                </tr>
            </tbody>
        </table>
    </section>

    <section>
        <h3 class="h5">Goals</h3>
        <dl class="stats-goals">
            <div>
                <dt>Weekly Hours</dt>
                <dd>
                    <output name="weeklyHoursText"></output>
                    <progress name="weeklyHoursBar" max="100" value="0"></progress>
                </dd>
            </div>
            <div>
                <dt>Monthly Hours</dt>
                <dd>
                    <output name="monthlyHoursText"></output>
                    <progress name="monthlyHoursBar" max="100" value="0"></progress>
                </dd>
            </div>
            <div>
                <dt>Weekly Tasks</dt>
                <dd>
                    <output name="weeklyTasksText"></output>
                    <progress name="weeklyTasksBar" max="100" value="0"></progress>
                </dd>
            </div>
            <div>
                <dt>Monthly Tasks</dt>
                <dd>
                    <output name="monthlyTasksText"></output>
                    <progress name="monthlyTasksBar" max="100" value="0"></progress>
                </dd>
            </div>
            <div>
                <dt>Daily Gap</dt>
                <dd>
                    <output name="dailyGapText"></output>
                    <progress name="dailyGapBar" max="100" value="0"></progress>
                </dd>
            </div>
            <div>
                <dt>Monthly Gap</dt>
                <dd>
                    <output name="monthlyGapText"></output>
                    <progress name="monthlyGapBar" max="100" value="0"></progress>
                </dd>
            </div>
        </dl>
    </section>

    <section>
        <h3 class="h5">12-Month Trend</h3>
        <trend-chart class="monthly-trend-chart"></trend-chart>
    </section>

    <section>
        <h3 class="h5">Daily Hours <span data-label="hoursChartMonthLabel">This Month</span></h3>
        <graph-chart
            width="600" height="200" padding="40"
            x-label="Day of Month" y-label="Hours"
            class="daily-hours-chart"
        ></graph-chart>
    </section>

    <section>
        <h3 class="h5">Completed Tasks <span data-label="tasksChartMonthLabel">This Month</span></h3>
        <graph-chart
            width="600" height="200" padding="40"
            x-label="Day of Month" y-label="Tasks"
            class="daily-tasks-chart"
        ></graph-chart>
    </section>

    <section>
        <h3 class="h5">Estimates Met <span data-label="estimatesChartMonthLabel">This Month</span></h3>
        <graph-chart
            width="600" height="200" padding="40"
            x-label="Day of Month" y-label="% Met"
            class="daily-estimates-chart"
        ></graph-chart>
    </section>

    <section>
        <h3 class="h5">Daily Gaps <span data-label="gapsChartMonthLabel">This Month</span></h3>
        <graph-chart
            width="600" height="200" padding="40"
            x-label="Day of Month" y-label="Hours"
            class="daily-gaps-chart"
        ></graph-chart>
    </section>
</div>`;

customElements.define('stats-page', class extends HTMLElement {
    #weeklyStats;
    #monthlyStats;
    #monthlyTrend;
    #settings;
    #unsubscribeSignals;
    #unsubscribeState;

    connectedCallback() {
        this.append(template.content.cloneNode(true));

        this.dispatchEvent(
            new ContextRequestEvent('state', (state, unsubscribe) => {
                this.#weeklyStats  = state.weeklyStats;
                this.#monthlyStats = state.monthlyStats;
                this.#monthlyTrend = state.monthlyTrend;
                this.#settings     = state.settings;
                this.#unsubscribeState = unsubscribe;

                this.#unsubscribeSignals = effect(
                    () => this.#render(),
                    this.#weeklyStats,
                    this.#monthlyStats,
                    this.#monthlyTrend,
                    this.#settings
                );
            }, true)
        );

        this.querySelector('[data-action="prev-week"]').addEventListener('click', () => {
            const weekOffset = (this.#weeklyStats?.value?.weekOffset ?? 0) - 1;
            this.#loadStats(weekOffset, this.#monthlyStats?.value?.monthOffset ?? 0);
        });
        this.querySelector('[data-action="next-week"]').addEventListener('click', () => {
            const weekOffset = Math.min(0, (this.#weeklyStats?.value?.weekOffset ?? 0) + 1);
            this.#loadStats(weekOffset, this.#monthlyStats?.value?.monthOffset ?? 0);
        });
        this.querySelector('[data-action="prev-month"]').addEventListener('click', () => {
            const monthOffset = (this.#monthlyStats?.value?.monthOffset ?? 0) - 1;
            this.#loadStats(this.#weeklyStats?.value?.weekOffset ?? 0, monthOffset);
        });
        this.querySelector('[data-action="next-month"]').addEventListener('click', () => {
            const monthOffset = Math.min(0, (this.#monthlyStats?.value?.monthOffset ?? 0) + 1);
            this.#loadStats(this.#weeklyStats?.value?.weekOffset ?? 0, monthOffset);
        });

        this._onHashChange = () => {
            if (window.location.hash === '#stats') {
                this.#loadStats();
            }
        };
        window.addEventListener('hashchange', this._onHashChange);

        if (window.location.hash === '#stats') {
            this.#loadStats();
        }
    }

    disconnectedCallback() {
        this.#unsubscribeSignals?.();
        this.#unsubscribeState?.();
        window.removeEventListener('hashchange', this._onHashChange);
    }

    #loadStats(weekOffset = 0, monthOffset = 0) {
        this.dispatchEvent(new CustomEvent('updateState', {
            bubbles: true,
            detail: { type: 'loadStats', weekOffset, monthOffset }
        }));
    }

    #render() {
        const weekly   = this.#weeklyStats?.value  || {};
        const monthly  = this.#monthlyStats?.value || {};
        const settings = this.#settings?.value     || {};

        const {
            weeklyHoursGoal  = 40,
            monthlyHoursGoal = 160,
            weeklyTasksGoal  = 10,
            monthlyTasksGoal = 40,
            dailyGapGoal     = 1,
            monthlyGapGoal   = 20
        } = settings;

        // Period navigation labels and Next-button state
        const weekLabelEl = this.querySelector('[data-label="weekRangeLabel"]');
        if (weekLabelEl) weekLabelEl.textContent = weekly.isCurrentWeek === false ? weekly.weekLabel : 'This Week';
        const monthLabelEl = this.querySelector('[data-label="monthRangeLabel"]');
        if (monthLabelEl) monthLabelEl.textContent = monthly.isCurrentMonth === false ? monthly.monthLabel : 'This Month';

        const nextWeekBtn = this.querySelector('[data-action="next-week"]');
        if (nextWeekBtn) nextWeekBtn.disabled = weekly.isCurrentWeek !== false;
        const nextMonthBtn = this.querySelector('[data-action="next-month"]');
        if (nextMonthBtn) nextMonthBtn.disabled = monthly.isCurrentMonth !== false;

        const monthChartLabel = monthly.isCurrentMonth === false ? monthly.monthLabel : 'This Month';
        for (const name of ['hoursChartMonthLabel', 'tasksChartMonthLabel', 'estimatesChartMonthLabel', 'gapsChartMonthLabel']) {
            const el = this.querySelector(`[data-label="${name}"]`);
            if (el) el.textContent = monthChartLabel;
        }

        // Totals
        this.#out('weeklyHours',    weekly.hours  != null ? `${weekly.hours} h`   : '—');
        this.#out('weeklyTasks',    weekly.tasksCompleted  != null ? weekly.tasksCompleted  : '—');
        this.#out('monthlyHours',   monthly.hours != null ? `${monthly.hours} h`  : '—');
        this.#out('weeklyAvgHours',  weekly.averageHoursPerDay  != null ? `${weekly.averageHoursPerDay} h/day`  : '—');
        this.#out('monthlyAvgHours', monthly.averageHoursPerDay != null ? `${monthly.averageHoursPerDay} h/day` : '—');
        this.#out('monthlyTasks',   monthly.tasksCompleted != null ? monthly.tasksCompleted : '—');
        this.#out('weeklyEstimatesMet',  this.#estimateRate(weekly));
        this.#out('monthlyEstimatesMet', this.#estimateRate(monthly));
        this.#out('monthlyGapHours', monthly.gaps != null ? `${monthly.gaps} h` : '—');

        // Goal progress
        this.#progress('weeklyHoursText',   'weeklyHoursBar',   weekly.hours,           weeklyHoursGoal,  'h');
        this.#progress('monthlyHoursText',  'monthlyHoursBar',  monthly.hours,          monthlyHoursGoal, 'h');
        this.#progress('weeklyTasksText',   'weeklyTasksBar',   weekly.tasksCompleted,  weeklyTasksGoal,  '');
        this.#progress('monthlyTasksText',  'monthlyTasksBar',  monthly.tasksCompleted, monthlyTasksGoal, '');

        // Daily gap goal only makes sense for "today", which only exists in the current month
        if (monthly.isCurrentMonth === false) {
            this.#out('dailyGapText', '—');
            const dailyGapBar = this.querySelector('progress[name="dailyGapBar"]');
            if (dailyGapBar) dailyGapBar.value = 0;
        } else {
            const todayDayNum = new Date().getDate();
            const todayGap = (monthly.dailyGaps || []).find(d => d.x === todayDayNum)?.y ?? 0;
            this.#progress('dailyGapText', 'dailyGapBar', todayGap, dailyGapGoal, 'h');
        }
        this.#progress('monthlyGapText', 'monthlyGapBar', monthly.gaps ?? 0,   monthlyGapGoal, 'h');

        // Charts — use workdaysInMonth for daily goal divisor
        const workdaysInMonth = monthly.workdaysInMonth || monthly.daysInMonth || 22;
        const dailyHoursGoal = workdaysInMonth > 0
            ? Math.round((monthlyHoursGoal / workdaysInMonth) * 10) / 10 : 0;
        const dailyTasksGoal = workdaysInMonth > 0
            ? Math.round((monthlyTasksGoal / workdaysInMonth) * 10) / 10 : 0;

        const hoursChart = this.querySelector('.daily-hours-chart');
        const tasksChart = this.querySelector('.daily-tasks-chart');
        const gapsChart  = this.querySelector('.daily-gaps-chart');
        if (hoursChart) {
            hoursChart.setAttribute('goal', dailyHoursGoal);
            hoursChart.data = monthly.dailyHours || [];
        }
        if (tasksChart) {
            tasksChart.setAttribute('goal', dailyTasksGoal);
            tasksChart.data = monthly.dailyCompletions || [];
        }
        const estimatesChart = this.querySelector('.daily-estimates-chart');
        if (estimatesChart) {
            estimatesChart.data = monthly.dailyEstimateRate || [];
        }
        if (gapsChart) {
            gapsChart.setAttribute('goal', dailyGapGoal);
            gapsChart.data = monthly.dailyGaps || [];
        }

        const trendChart = this.querySelector('.monthly-trend-chart');
        if (trendChart) {
            trendChart.setAttribute('goal', monthlyTasksGoal);
            trendChart.data = this.#monthlyTrend?.value || [];
        }
    }

    #estimateRate({ estimatesMet, tasksCompleted } = {}) {
        if (estimatesMet == null) return '—';
        const pct = tasksCompleted > 0 ? Math.round((estimatesMet / tasksCompleted) * 100) : 0;
        return `${estimatesMet}/${tasksCompleted} (${pct}%)`;
    }

    #out(name, value) {
        const el = this.querySelector(`output[name="${name}"]`);
        if (el) el.value = value;
    }

    #progress(textName, barName, actual = 0, goal = 1, unit) {
        const a = actual ?? 0;
        const pct = goal > 0 ? Math.min(100, Math.round((a / goal) * 100)) : 0;
        this.#out(textName, `${a}${unit} / ${goal}${unit} goal (${pct}%)`);
        const bar = this.querySelector(`progress[name="${barName}"]`);
        if (bar) bar.value = pct;
    }
});
