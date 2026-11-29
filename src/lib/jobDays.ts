// The days a job actually runs, including the ones it does not.
//
// A job's schedule has until now been a start date and a number of days, and
// the dates were worked out from those two: `getWorkingDates` walks forward
// from the start and takes the next N working days. That describes a job that
// starts and runs to the end without stopping.
//
// Real jobs stop. The client goes away for a fortnight, the render is not dry,
// a bigger job cuts in, the weather sits in for a week. The job then runs
// three days in March, nothing for three weeks, and four more days in April —
// and a start date with "seven days" cannot say that. Worse, saving the job
// from the modal *recomputed* the list from the start and the count, so any
// gap somebody had managed to record was flattened back into a contiguous run
// the next time the client's phone number was edited.
//
// `np_jobs.scheduled_dates` is already a plain list of dates, which can hold
// gaps perfectly well. What was missing was a way to put them there and read
// them back as what they are: stretches of work with pauses between them.
//
// Everything here is pure — no hooks, no Supabase, no today().

import { addDays, isWorkDay, normaliseDate } from './utils'

/** One unbroken run of days the job is on site. */
export interface Stretch {
  from: string
  to: string
  /** How many days the job is on site in this run. */
  days: number
  /**
   * Days between the end of the previous stretch and this one's start,
   * counting only days the job could have been worked. Null on the first
   * stretch, which has nothing to be paused from.
   *
   * This is the number worth seeing: "resumed 18 days later" is the story of
   * the job, and a schedule that only showed the dates made you count it on
   * your fingers.
   */
  pausedDays: number | null
}

const clean = (dates: unknown): string[] => {
  const list = Array.isArray(dates) ? dates : []
  const out = new Set<string>()
  for (const d of list) {
    const n = normaliseDate(typeof d === 'string' ? d.trim() : '')
    if (n) out.add(n)
  }
  return [...out].sort()
}

/** The next day the job could be worked after this one. */
export const nextWorkDay = (date: string, workWeekends = false): string => {
  let d = addDays(date, 1)
  // A weekend is not a pause when nobody works weekends. Capped so a bad
  // date string cannot spin: seven steps always clears a weekend.
  for (let i = 0; i < 7 && !isWorkDay(d, workWeekends); i++) d = addDays(d, 1)
  return d
}

/** Working days from `from` up to but not including `to`. */
function workDaysBetween(from: string, to: string, workWeekends: boolean): number {
  let n = 0
  let d = nextWorkDay(from, workWeekends)
  // 400 is well past any real pause and stops a reversed pair looping.
  while (d < to && n < 400) { n++; d = nextWorkDay(d, workWeekends) }
  return n
}

/**
 * A list of dates read as the runs of work it is.
 *
 * Two dates belong to the same run when the second is the next day the job
 * could have been worked — so Friday and the following Monday are one run,
 * not two, for anybody who does not work weekends. That is the whole point:
 * a weekend is not a pause, and a schedule that reported it as one would cry
 * wolf on every job.
 */
export function stretches(dates: unknown, workWeekends = false): Stretch[] {
  const list = clean(dates)
  const out: Stretch[] = []
  for (const d of list) {
    const last = out[out.length - 1]
    if (last && nextWorkDay(last.to, workWeekends) === d) {
      last.to = d
      last.days++
      continue
    }
    out.push({
      from: d, to: d, days: 1,
      pausedDays: last ? workDaysBetween(last.to, d, workWeekends) : null,
    })
  }
  return out
}

export interface StretchSpec {
  /** First day of the run. */
  start: string
  /** How many days to work, counted in days on site. */
  days?: number | null
  /** Or: the last day of the run, inclusive. Wins over `days` when both are given. */
  until?: string | null
  workWeekends?: boolean
}

/** The hard ceiling on one stretch, so a mistyped year cannot add 40,000 days. */
export const MAX_STRETCH_DAYS = 260

/**
 * The dates one stretch covers.
 *
 * Either form is accepted because both are how the day is described out loud:
 * "another four days from Monday" when the work is what is known, and "he is
 * back on the 3rd and we finish on the 19th" when the window is.
 *
 * Non-working days are skipped, never consumed: "four days from Friday"
 * means Friday and the following Monday, Tuesday, Wednesday — four days of
 * work, not one day and a weekend.
 */
export function stretchDates(spec: StretchSpec): { dates: string[]; error: string } {
  const ww = spec.workWeekends ?? false
  const start = normaliseDate((spec.start ?? '').trim())
  if (!start) return { dates: [], error: 'Pick the day the work starts.' }

  const until = normaliseDate((spec.until ?? '').trim() || '')
  if (until) {
    if (until < start) return { dates: [], error: 'The last day is before the first.' }
    const dates: string[] = []
    let d = isWorkDay(start, ww) ? start : nextWorkDay(start, ww)
    while (d <= until && dates.length <= MAX_STRETCH_DAYS) { dates.push(d); d = nextWorkDay(d, ww) }
    if (!dates.length)
      return { dates: [], error: ww ? '' : 'That is a weekend — no working days in it.' }
    if (dates.length > MAX_STRETCH_DAYS)
      return { dates: [], error: `That is over ${MAX_STRETCH_DAYS} working days. Add it in shorter runs.` }
    return { dates, error: '' }
  }

  const days = Math.floor(Number(spec.days))
  if (!Number.isFinite(days) || days < 1)
    return { dates: [], error: 'Enter how many days, or a date to work until.' }
  if (days > MAX_STRETCH_DAYS)
    return { dates: [], error: `That is more than ${MAX_STRETCH_DAYS} days. Add it in shorter runs.` }

  const dates: string[] = []
  let d = isWorkDay(start, ww) ? start : nextWorkDay(start, ww)
  while (dates.length < days) { dates.push(d); d = nextWorkDay(d, ww) }
  return { dates, error: '' }
}

/**
 * Existing days plus a new stretch.
 *
 * Added, never replaced — which is the difference between this and every
 * existing path. A job on hold gets its second stretch without losing the
 * first, and a stretch that happens to overlap days already recorded does not
 * double them up, because a day is either worked or it is not.
 */
export function addStretch(existing: unknown, spec: StretchSpec): { dates: string[]; error: string } {
  const { dates, error } = stretchDates(spec)
  if (error) return { dates: clean(existing), error }
  return { dates: [...new Set([...clean(existing), ...dates])].sort(), error: '' }
}

/** Existing days with one stretch taken out, by its own first and last day. */
export function removeStretch(existing: unknown, from: string, to: string): string[] {
  const a = normaliseDate(from) ?? from
  const b = normaliseDate(to) ?? to
  return clean(existing).filter(d => d < a || d > b)
}

/** Existing days with a single day taken out. */
export function removeDay(existing: unknown, date: string): string[] {
  const d = normaliseDate(date) ?? date
  return clean(existing).filter(x => x !== d)
}

/**
 * The three job columns that describe a schedule, kept in step.
 *
 * `sched_start` and `est_days` are read all over the app — the dashboard, the
 * attention list, the rate dataset — so a job whose list says one thing and
 * whose start date says another is the bug that put the calendar and the Jobs
 * page out of step before. With gaps, `est_days` is days *on site*, not the
 * span: a job with 3 days in March and 4 in April is 7 days of work, which is
 * what it costs and what it is quoted as.
 */
export function scheduleFields(dates: unknown): {
  scheduled_dates: string[]; sched_start: string | null; est_days: number | null
} {
  const list = clean(dates)
  return {
    scheduled_dates: list,
    sched_start: list[0] ?? null,
    est_days: list.length || null,
  }
}

/** Total days on site, and the calendar span they are spread across. */
export function scheduleSummary(dates: unknown, workWeekends = false): {
  days: number; runs: Stretch[]; from: string | null; to: string | null
  /** Working days lost to pauses between runs. */
  paused: number
} {
  const runs = stretches(dates, workWeekends)
  return {
    days: runs.reduce((s, r) => s + r.days, 0),
    runs,
    from: runs[0]?.from ?? null,
    to: runs[runs.length - 1]?.to ?? null,
    paused: runs.reduce((s, r) => s + (r.pausedDays ?? 0), 0),
  }
}

/** What one scheduled day is, within the run it belongs to. */
export interface DayMark {
  /** 1-based run this day is in, and how many runs the job has in all. */
  run: number
  runs: number
  /** First or last day of its own run — not of the job. */
  runStart: boolean
  runEnd: boolean
  /** The job's very first and very last scheduled day. */
  jobStart: boolean
  jobEnd: boolean
  /** Working days the job was paused before this run, on its first day. */
  pausedBefore: number | null
  /** Working days the job pauses after this run, on its last day. */
  pausedAfter: number | null
}

/**
 * Every scheduled day, told what it is.
 *
 * The calendar marked the job's first day and its last day and nothing else,
 * which on a job that stops reads as one continuous run from March to April
 * with the five weeks in between simply blank. The pause is the thing worth
 * seeing on a calendar — it is the gap you are trying to fill — so each run
 * gets its own start and end, and the day work stops carries how long for.
 */
export function dayMarks(dates: unknown, workWeekends = false): Map<string, DayMark> {
  const runs = stretches(dates, workWeekends)
  const marks = new Map<string, DayMark>()
  const list = [...new Set(scheduleFields(dates).scheduled_dates)]

  runs.forEach((r, i) => {
    const next = runs[i + 1]
    for (const d of list) {
      if (d < r.from || d > r.to) continue
      marks.set(d, {
        run: i + 1,
        runs: runs.length,
        runStart: d === r.from,
        runEnd: d === r.to,
        jobStart: i === 0 && d === r.from,
        jobEnd: i === runs.length - 1 && d === r.to,
        pausedBefore: d === r.from ? r.pausedDays : null,
        pausedAfter: d === r.to ? (next?.pausedDays ?? null) : null,
      })
    }
  })
  return marks
}

/**
 * The same shape of work, moved to a new start date.
 *
 * A job pushed back a week does not become a different job: three days, a
 * fortnight off, four more days is still that, a week later. Shifting by the
 * calendar offset and re-landing each day on a working day keeps the shape,
 * where recomputing from the start date would flatten the pause out of it.
 */
export function shiftTo(existing: unknown, newStart: string, workWeekends = false): string[] {
  const list = clean(existing)
  const start = normaliseDate(newStart)
  if (!list.length || !start) return list

  const offset = daysApart(list[0], start)
  if (offset === 0) return list
  const out = new Set<string>()
  for (const d of list) {
    const moved = addDays(d, offset)
    out.add(isWorkDay(moved, workWeekends) ? moved : nextWorkDay(moved, workWeekends))
  }
  return [...out].sort()
}

/** Whole calendar days from one date to another, signed. */
function daysApart(from: string, to: string): number {
  const a = Date.parse(`${from}T00:00:00`), b = Date.parse(`${to}T00:00:00`)
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0
  return Math.round((b - a) / 86400000)
}

/**
 * The same schedule grown or trimmed to a given number of days on site.
 *
 * Days are added after the last one and taken off the end, so the pauses
 * already recorded survive. Saying "it is eight days, not seven" about a job
 * that stopped in the middle means one more day at the end — not that the
 * pause never happened.
 */
export function resizeTo(existing: unknown, days: number, workWeekends = false): string[] {
  const list = clean(existing)
  const want = Math.floor(Number(days))
  if (!Number.isFinite(want) || want < 0) return list
  if (want === 0) return []
  if (!list.length) return []
  if (want === list.length) return list
  if (want < list.length) return list.slice(0, want)

  const out = [...list]
  let d = out[out.length - 1]
  while (out.length < want && out.length < MAX_STRETCH_DAYS) {
    d = nextWorkDay(d, workWeekends)
    out.push(d)
  }
  return out
}
