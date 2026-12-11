// Integration tests: running average of hours worked per day on the Stats page.
// Average = total workday hours / number of workdays with logged time.
import TimesheetDB from '../timesheetDb.js';
import '../stats/stats.js';

async function seedEntries(entries) {
    const db = await TimesheetDB();
    for (const task of await db.getAllTasksIncludingDeleted(1000)) await db.permanentlyDeleteTask(task.exid);
    for (const entry of await db.getAllEntries()) await db.permanentlyDeleteEntry(entry.id);
    const deleted = [];
    for await (const e of db.getDeletedEntries()) deleted.push(e);
    for (const e of deleted) await db.permanentlyDeleteEntry(e.id);
    await db.addTask({ exid: 'AVG', description: 'Avg task', lastModified: new Date(), deleted: false });
    for (const entry of entries) await db.addEntry({ task: 'AVG', lastModified: entry.start, deleted: false, ...entry });
}

// Day in Monday-based week at weekOffset; weekdayOffset 0 = Mon … 6 = Sun
function weekDay(weekOffset, weekdayOffset, hours) {
    const d = new Date();
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7) + weekOffset * 7 + weekdayOffset);
    d.setHours(hours, 0, 0, 0);
    return d;
}

function monthWorkday(monthOffset, day, hours) {
    const now = new Date();
    const d = new Date(now.getFullYear(), now.getMonth() + monthOffset, day, hours, 0, 0, 0);
    while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() + 1);
    return d;
}

const appContext = () => document.querySelector('app-context');

TestRunner.test('average hours: weekly average divides by days worked, ignoring weekends', async () => {
    await seedEntries([
        { id: 'avg_w1', start: weekDay(-1, 0, 9), end: weekDay(-1, 0, 13) },  // Mon 4h
        { id: 'avg_w2', start: weekDay(-1, 2, 9), end: weekDay(-1, 2, 12) },  // Wed 3h
        { id: 'avg_w3', start: weekDay(-1, 2, 13), end: weekDay(-1, 2, 15) }, // Wed +2h
        { id: 'avg_w4', start: weekDay(-1, 5, 9), end: weekDay(-1, 5, 17) }   // Sat 8h (not a workday)
    ]);

    await appContext().handleLoadStats({ weekOffset: -1 });

    const weekly = appContext().weeklyStats.value;
    TestRunner.assertEquals(weekly.hours, 9, 'Weekly total should be 9h');
    TestRunner.assertEquals(weekly.daysWorked, 2, 'Two workdays had logged time');
    TestRunner.assertEquals(weekly.averageHoursPerDay, 4.5, 'Average should be 4.5h/day');
});

TestRunner.test('average hours: monthly average e.g. 8.5 per day', async () => {
    await seedEntries([
        { id: 'avg_m1', start: monthWorkday(-1, 5, 8), end: monthWorkday(-1, 5, 16) },   // 8h
        { id: 'avg_m2', start: monthWorkday(-1, 12, 8), end: monthWorkday(-1, 12, 17) }  // 9h
    ]);

    await appContext().handleLoadStats({ monthOffset: -1 });

    const monthly = appContext().monthlyStats.value;
    TestRunner.assertEquals(monthly.daysWorked, 2, 'Two workdays had logged time');
    TestRunner.assertEquals(monthly.averageHoursPerDay, 8.5, 'Average should be 8.5h/day');
});

TestRunner.test('average hours: zero when nothing logged, and rendered on stats page', async () => {
    await seedEntries([]);
    await appContext().handleLoadStats({ weekOffset: -1, monthOffset: -1 });

    TestRunner.assertEquals(appContext().weeklyStats.value.averageHoursPerDay, 0, 'Weekly avg 0 with no entries');
    TestRunner.assertEquals(appContext().monthlyStats.value.averageHoursPerDay, 0, 'Monthly avg 0 with no entries');

    await seedEntries([
        { id: 'avg_r1', start: monthWorkday(-1, 5, 8), end: monthWorkday(-1, 5, 16) },
        { id: 'avg_r2', start: monthWorkday(-1, 12, 8), end: monthWorkday(-1, 12, 17) }
    ]);
    const page = document.createElement('stats-page');
    appContext().appendChild(page);
    await appContext().handleLoadStats({ weekOffset: -1, monthOffset: -1 });
    await new Promise(r => setTimeout(r, 50));

    const out = page.querySelector('output[name="monthlyAvgHours"]');
    TestRunner.assert(out, 'Monthly avg output should exist');
    TestRunner.assertEquals(out.value, '8.5 h/day', 'Monthly avg should render as 8.5 h/day');
    page.remove();
});
