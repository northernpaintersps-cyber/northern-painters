// Adding days to a job that has already started.
//
// A job used to be described by a start date and a number of days, which can
// only say "it starts here and runs until it is done". Jobs that stop — the
// client away, a builder not finished, a week of rain — had nowhere to put
// the second half of the work, and the schedule read as though the job had
// run straight through.
//
// So days are added a stretch at a time, either "another four days from
// Monday" or "back on the 3rd, finishing on the 19th", and each stretch is
// added to the ones already there. The runs are listed with the pause between
// them shown, because "resumed 18 days later" is the fact worth seeing.

import { useState } from 'react'
import { Input } from '@/components/ui/Field'
import { fmtDate } from '@/lib/utils'
import {
  addStretch, removeStretch, removeDay, scheduleSummary, type Stretch,
} from '@/lib/jobDays'
import { Plus, X, Pause } from 'lucide-react'

interface Props {
  dates: string[]
  onChange: (dates: string[]) => void
  workWeekends?: boolean
}

const dayWord = (n: number) => `${n} day${n === 1 ? '' : 's'}`

/** "Mon 2 Mar", or "Mon 2 Mar – Wed 4 Mar" for a run of more than one. */
const runLabel = (r: Stretch) =>
  r.from === r.to ? fmtDate(r.from) : `${fmtDate(r.from)} – ${fmtDate(r.to)}`

export default function JobDaysEditor({ dates, onChange, workWeekends = false }: Props) {
  const [start, setStart] = useState('')
  // Either of these; the end date wins if both are filled in.
  const [days, setDays] = useState('')
  const [until, setUntil] = useState('')
  const [error, setError] = useState('')

  const s = scheduleSummary(dates, workWeekends)

  function add() {
    const r = addStretch(dates, {
      start,
      days: days === '' ? null : Number(days),
      until: until || null,
      workWeekends,
    })
    if (r.error) { setError(r.error); return }
    setError('')
    onChange(r.dates)
    // The start is cleared but the shape of the entry is not: adding a third
    // stretch is usually the same sort of thing as the second.
    setStart(''); setUntil('')
  }

  return (
    <div className="space-y-3">
      {/* ── What is scheduled now ── */}
      {s.runs.length === 0 ? (
        <p className="text-xs text-gray-500">
          No days scheduled yet. Add the first stretch below — you can add more later
          without disturbing it, which is how a job that goes on hold gets recorded.
        </p>
      ) : (
        <div className="bg-gray-50 rounded-lg p-3">
          <div className="flex items-baseline justify-between mb-2">
            <p className="text-xs font-medium text-gray-700">
              {dayWord(s.days)} on site
              {s.runs.length > 1 && <span className="text-gray-500"> over {s.runs.length} stretches</span>}
            </p>
            {s.from && s.to && s.from !== s.to && (
              <p className="text-[11px] text-gray-500">{fmtDate(s.from)} → {fmtDate(s.to)}</p>
            )}
          </div>

          <div className="space-y-1.5">
            {s.runs.map(r => (
              <div key={r.from}>
                {/* The pause is shown between the runs it separates, not as a
                    property of one of them — that is where it happened. */}
                {r.pausedDays !== null && r.pausedDays > 0 && (
                  <div className="flex items-center gap-1.5 text-[11px] text-amber-700 py-1 pl-1">
                    <Pause size={11} />
                    on hold {dayWord(r.pausedDays)}
                  </div>
                )}
                <div className="flex items-center gap-2 bg-white border border-gray-200 rounded-md px-2.5 py-1.5">
                  <span className="text-xs text-gray-900 flex-1">{runLabel(r)}</span>
                  <span className="text-[11px] text-gray-500">{dayWord(r.days)}</span>
                  <button type="button" title="Remove this stretch"
                    onClick={() => onChange(removeStretch(dates, r.from, r.to))}
                    className="text-gray-400 hover:text-red-600 p-0.5">
                    <X size={13} />
                  </button>
                </div>
                {/* A single rained-out day in the middle of a run comes out
                    one day at a time, so the run does not have to be rebuilt
                    to take one day off it. */}
                {r.days > 1 && (
                  <div className="flex flex-wrap gap-1 mt-1 pl-1">
                    {dates.filter(d => d >= r.from && d <= r.to).map(d => (
                      <button key={d} type="button" title="Drop this day"
                        onClick={() => onChange(removeDay(dates, d))}
                        className="text-[10px] bg-blue-50 text-blue-700 hover:bg-red-50 hover:text-red-700 px-1.5 py-0.5 rounded">
                        {fmtDate(d)}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>

          {s.paused > 0 && (
            <p className="text-[11px] text-gray-500 mt-2">
              {dayWord(s.paused)} of working time lost to pauses.
            </p>
          )}
        </div>
      )}

      {/* ── Adding a stretch ── */}
      <div className="border border-gray-200 rounded-lg p-3 space-y-2">
        <p className="text-xs font-medium text-gray-700">
          {s.runs.length ? 'Add more days' : 'Add days'}
        </p>
        <div className="grid grid-cols-3 gap-2">
          <Input label="Starting" type="date" value={start} onChange={e => setStart(e.target.value)} />
          <Input label="For (days)" type="number" min={1} step={1} value={days}
            onChange={e => setDays(e.target.value)} placeholder="4"
            disabled={!!until} />
          <Input label="Or until" type="date" value={until} onChange={e => setUntil(e.target.value)} />
        </div>
        <p className="text-[11px] text-gray-500">
          {workWeekends
            ? 'Every day counts, weekends included.'
            : 'Weekends are skipped — four days from a Friday means Friday plus Monday to Wednesday.'}
        </p>
        {error && (
          <p className="text-red-700 text-xs bg-red-50 border border-red-200 rounded px-2 py-1">{error}</p>
        )}
        <button type="button" onClick={add} disabled={!start}
          className="w-full flex items-center justify-center gap-1.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white text-xs font-semibold rounded-md py-2">
          <Plus size={13} /> Add these days
        </button>
      </div>
    </div>
  )
}
