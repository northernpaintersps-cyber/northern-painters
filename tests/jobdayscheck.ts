// Jobs that stop and start again.
//
// Every assertion here is a case from a real job: a week lost to weather, a
// client away, a fortnight's wait for a builder. The thing being protected is
// that adding a second stretch does not erase the first, and that a weekend is
// never reported as the job being on hold.

import {
  stretchDates, addStretch, removeStretch, removeDay, stretches,
  scheduleFields, scheduleSummary, nextWorkDay, dayMarks, shiftTo, resizeTo,
  MAX_STRETCH_DAYS,
} from '@/lib/jobDays'

let fail = 0
const ok = (c: boolean, m: string) => { if (!c) { fail++; console.log('FAIL', m) } else console.log('ok  ', m) }
const eq = (a: unknown, b: unknown, m: string) =>
  ok(JSON.stringify(a) === JSON.stringify(b), `${m}${JSON.stringify(a) === JSON.stringify(b) ? '' : ` — got ${JSON.stringify(a)}`}`)

// 2026-03-02 is a Monday. 03-06 Friday, 03-07 Saturday, 03-09 Monday.

// ── N days from a date ──────────────────────────────────────
eq(stretchDates({ start: '2026-03-02', days: 3 }).dates,
   ['2026-03-02', '2026-03-03', '2026-03-04'], 'three days from a Monday are that week')

eq(stretchDates({ start: '2026-03-05', days: 3 }).dates,
   ['2026-03-05', '2026-03-06', '2026-03-09'],
   'three days from a Thursday run over the weekend — days of work, not days on the calendar')

eq(stretchDates({ start: '2026-03-07', days: 2 }).dates,
   ['2026-03-09', '2026-03-10'],
   'a stretch started on a Saturday begins on the Monday, rather than silently losing a day')

eq(stretchDates({ start: '2026-03-07', days: 2, workWeekends: true }).dates,
   ['2026-03-07', '2026-03-08'], 'unless weekends are worked, in which case Saturday is a day')

eq(stretchDates({ start: '2026-03-02', days: 1 }).dates, ['2026-03-02'], 'one day is one day')

// ── From one date until another ─────────────────────────────
eq(stretchDates({ start: '2026-03-02', until: '2026-03-04' }).dates,
   ['2026-03-02', '2026-03-03', '2026-03-04'], 'a window is inclusive of both ends')

eq(stretchDates({ start: '2026-03-05', until: '2026-03-10' }).dates,
   ['2026-03-05', '2026-03-06', '2026-03-09', '2026-03-10'],
   'and leaves the weekend out of the middle')

ok(stretchDates({ start: '2026-03-04', until: '2026-03-02' }).error.includes('before'),
   'a window that runs backwards is refused, not quietly emptied')
ok(stretchDates({ start: '2026-03-07', until: '2026-03-08' }).error.includes('weekend'),
   'a window that is only a weekend says so')

// Both given: the window wins, because it is the more specific thing to say.
eq(stretchDates({ start: '2026-03-02', days: 99, until: '2026-03-03' }).dates,
   ['2026-03-02', '2026-03-03'], 'given both, the end date wins over the day count')

// ── Refusals ────────────────────────────────────────────────
ok(stretchDates({ start: '', days: 3 }).error.length > 0, 'no start date is refused')
ok(stretchDates({ start: 'rubbish', days: 3 }).error.length > 0, 'junk for a start date is refused')
ok(stretchDates({ start: '2026-03-02' }).error.includes('how many'), 'neither a count nor an end is refused')
ok(stretchDates({ start: '2026-03-02', days: 0 }).error.length > 0, 'zero days is refused')
ok(stretchDates({ start: '2026-03-02', days: -4 }).error.length > 0, 'and so is a negative')
ok(stretchDates({ start: '2026-03-02', days: 9999 }).error.includes(String(MAX_STRETCH_DAYS)),
   'a mistyped year-sized figure is capped rather than adding four thousand days')
ok(stretchDates({ start: '2026-03-02', until: '2046-03-02' }).error.length > 0,
   'and so is a window twenty years wide')

// ── Adding a stretch keeps what was there ───────────────────
// The whole reason this exists: three days in March, the client goes away,
// four more in April. Saving the job must not flatten that into one run.
{
  const first = addStretch([], { start: '2026-03-02', days: 3 })
  eq(first.dates, ['2026-03-02', '2026-03-03', '2026-03-04'], 'a first stretch on an empty job')

  const both = addStretch(first.dates, { start: '2026-04-06', days: 4 })
  eq(both.dates.length, 7, 'a second stretch adds to the first instead of replacing it')
  ok(both.dates[0] === '2026-03-02' && both.dates[6] === '2026-04-09', 'and sits after it in order')

  const runs = stretches(both.dates)
  eq(runs.length, 2, 'read back as two runs')
  eq(runs[0], { from: '2026-03-02', to: '2026-03-04', days: 3, pausedDays: null }, 'the first run')
  eq(runs[1].from, '2026-04-06', 'the second starts where the job resumed')
  eq(runs[1].days, 4, 'with its own day count')
  ok((runs[1].pausedDays ?? 0) > 15, 'and says how many working days the job sat idle')

  eq(scheduleFields(both.dates).est_days, 7,
     'est_days is days on site — 7 — not the five weeks they are spread over')
  eq(scheduleFields(both.dates).sched_start, '2026-03-02', 'and the start is still the first day')

  const s = scheduleSummary(both.dates)
  eq(s.days, 7, 'the summary counts days worked')
  eq([s.from, s.to], ['2026-03-02', '2026-04-09'], 'and the span they cover')
  ok(s.paused > 15, 'with the idle days called out')
}

// A stretch added out of order still lands in the right place.
{
  const r = addStretch(['2026-04-06'], { start: '2026-03-02', days: 2 })
  eq(r.dates, ['2026-03-02', '2026-03-03', '2026-04-06'], 'an earlier stretch added later sorts itself')
  eq(scheduleFields(r.dates).sched_start, '2026-03-02', 'and moves the start date back')
}

// Overlapping the same days twice does not count them twice — a day is
// either worked or it is not, and a double entry would overstate the job.
{
  const a = addStretch([], { start: '2026-03-02', days: 3 })
  const b = addStretch(a.dates, { start: '2026-03-03', days: 3 })
  eq(b.dates, ['2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05'],
     'an overlapping stretch merges rather than doubling the shared days')
  eq(stretches(b.dates).length, 1, 'and reads as one continuous run')
}

// A refused stretch leaves the job exactly as it was.
{
  const was = ['2026-03-02', '2026-03-03']
  const r = addStretch(was, { start: '2026-03-02', days: 0 })
  eq(r.dates, was, 'a refused stretch changes nothing')
  ok(r.error.length > 0, 'and says why')
}

// ── A weekend is not a pause ────────────────────────────────
eq(stretches(['2026-03-06', '2026-03-09']).length, 1,
   'Friday and the following Monday are one run — the weekend is not the job being on hold')
eq(stretches(['2026-03-06', '2026-03-09'], true).length, 2,
   'but for somebody who works weekends it genuinely is a two-day gap')
eq(stretches(['2026-03-02', '2026-03-04'])[1].pausedDays, 1,
   'a single day off in the middle of a week is one day paused')
eq(nextWorkDay('2026-03-06'), '2026-03-09', 'the day after Friday is Monday')
eq(nextWorkDay('2026-03-06', true), '2026-03-07', 'unless weekends are worked')

// ── Taking days back out ────────────────────────────────────
{
  const all = ['2026-03-02', '2026-03-03', '2026-04-06', '2026-04-07']
  eq(removeStretch(all, '2026-04-06', '2026-04-07'), ['2026-03-02', '2026-03-03'],
     'a whole run can be dropped — the job came off hold somewhere else')
  eq(removeDay(all, '2026-03-03'), ['2026-03-02', '2026-04-06', '2026-04-07'],
     'or a single rained-out day')
  eq(removeStretch(all, '2026-03-02', '2026-04-07'), [], 'and clearing everything is allowed')
  eq(scheduleFields([]), { scheduled_dates: [], sched_start: null, est_days: null },
     'an empty schedule reads as no schedule, not as a job starting on day zero')
}

// ── Junk in the stored list ─────────────────────────────────
eq(stretches(null), [], 'a job that has never been scheduled has no runs')
eq(stretches('not a list'), [], 'nor does a column holding something odd')
eq(clean_(['2026-03-02', '', null, '2026-03-02', 'rubbish']), ['2026-03-02'],
   'blanks, duplicates and junk are dropped rather than rendered as days')
// `clean` is private; exercised through the public path.
function clean_(v: unknown) { return scheduleFields(v).scheduled_dates }

// Dates stored the old Australian way still read.
eq(clean_(['02-03-2026']), ['2026-03-02'], 'a dd-mm-yyyy date from an older import is understood')


// ── What each day is, for the calendar ──────────────────────
// The calendar marked the job's first and last day only, so a job that
// stopped for five weeks read as one unbroken run with a blank middle.
{
  const dates = ['2026-03-05', '2026-03-06', '2026-03-09', '2026-04-06', '2026-04-07']
  const m = dayMarks(dates)
  eq(m.size, 5, 'every scheduled day is marked')

  ok(m.get('2026-03-05')!.jobStart, 'the job starts on its first day')
  ok(m.get('2026-03-05')!.runStart, 'which is also the start of its run')
  ok(!m.get('2026-03-06')!.runStart && !m.get('2026-03-06')!.runEnd, 'a middle day is neither')
  ok(!m.get('2026-03-06')!.jobStart, 'and is not the job start')

  // The day work stops is the one that should say so on a calendar.
  ok(m.get('2026-03-09')!.runEnd, 'the last day before the pause ends its run')
  ok(!m.get('2026-03-09')!.jobEnd, 'but is not the end of the job')
  eq(m.get('2026-03-09')!.pausedAfter, 19, 'and carries how long the job then sits idle')

  ok(m.get('2026-04-06')!.runStart, 'the day work resumes starts a new run')
  ok(!m.get('2026-04-06')!.jobStart, 'without pretending to be the start of the job')
  eq(m.get('2026-04-06')!.pausedBefore, 19, 'and says how long it had been waiting')
  eq(m.get('2026-04-06')!.run, 2, 'numbered as the second run')
  eq(m.get('2026-04-06')!.runs, 2, 'of two')

  ok(m.get('2026-04-07')!.jobEnd && m.get('2026-04-07')!.runEnd, 'the final day ends both')
  eq(m.get('2026-04-07')!.pausedAfter, null, 'with nothing after it')
}
{
  // An unbroken job must look exactly as it always did — one start, one end,
  // and no pause anywhere, weekend included.
  const m = dayMarks(['2026-03-05', '2026-03-06', '2026-03-09'])
  eq([...m.values()].filter(v => v.runStart).length, 1, 'a continuous job has one start')
  eq([...m.values()].filter(v => v.runEnd).length, 1, 'and one end')
  eq([...m.values()].every(v => v.pausedAfter === null && v.pausedBefore === null), true,
     'and no pause — the weekend in the middle is not one')
  ok(m.get('2026-03-09')!.jobEnd, 'the Monday after the weekend is still the last day')
}
eq(dayMarks([]).size, 0, 'an unscheduled job marks nothing')
eq(dayMarks(null).size, 0, 'and neither does a missing list')


// ── Moving and resizing a job that has stopped ──────────────
// The Schedule page edits a start date and a day count inline. Both used to
// rebuild the list as one straight run, so a single keystroke there erased
// every pause the job had.
{
  const gapped = ['2026-03-05', '2026-03-06', '2026-03-09', '2026-04-06', '2026-04-07']

  const moved = shiftTo(gapped, '2026-03-12')   // a week later
  eq(moved.length, 5, 'moving the start keeps every day')
  eq(moved[0], '2026-03-12', 'and lands on the new start')
  eq(stretches(moved).length, 2, 'the job still stops in the middle')
  eq(stretches(moved)[1].pausedDays, stretches(gapped)[1].pausedDays,
     'and sits idle for exactly as long — the shape moved, it did not change')

  // A shift that would drop a day on a Saturday puts it on the Monday
  // rather than scheduling the crew for the weekend.
  ok(shiftTo(['2026-03-05'], '2026-03-07')[0] === '2026-03-09',
     'a day shifted onto a weekend lands on the next working day')
  eq(shiftTo(gapped, ''), gapped, 'a blank start date changes nothing')
  eq(shiftTo([], '2026-03-12'), [], 'and an unscheduled job stays unscheduled')

  const grown = resizeTo(gapped, 7)
  eq(grown.length, 7, 'growing the day count adds days')
  eq(grown.slice(0, 5), gapped, 'after the ones already there')
  eq(stretches(grown).length, 2, 'without closing the gap')
  eq(grown[5], '2026-04-08', 'the new days continue the last run')

  const trimmed = resizeTo(gapped, 4)
  eq(trimmed, gapped.slice(0, 4), 'trimming takes days off the end')
  eq(stretches(trimmed).length, 2, 'and still stops where it stopped')

  eq(resizeTo(gapped, 5), gapped, 'the same count changes nothing')
  eq(resizeTo(gapped, 0), [], 'zero days unschedules the job')
  eq(resizeTo(gapped, -2), gapped, 'a negative is ignored rather than emptying it')
  eq(resizeTo([], 3), [], 'and there is nothing to extend from on an unscheduled job')
}

console.log(fail ? `\n${fail} FAILED` : '\nall passed')
process.exit(fail ? 1 : 0)
