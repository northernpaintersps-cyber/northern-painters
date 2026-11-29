import { useState, useMemo } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { supabase, selectAll } from '@/lib/supabase'
import { useAuth } from '@/lib/auth'
import { Modal } from '@/components/ui/Modal'
import JobDayPanel from '@/components/JobDayPanel'
import JobPicker from '@/components/JobPicker'
import { Input, Select, TextArea } from '@/components/ui/Field'
import { fmtDate, genId, today, addDays, getJobScheduledDates, localDate, parseLocal } from '@/lib/utils'
import { ChevronLeft, ChevronRight, Plus, Loader2, Trash2, X, CloudOff, CloudSun } from 'lucide-react'
import { Link } from 'react-router-dom'
import { invalidateTable } from '@/lib/queryKeys'
import { onCalendar, isDoneJob, calendarDates } from '@/lib/calendarJobs'
import { dayMarks } from '@/lib/jobDays'
import { useWeather, isWet } from '@/lib/weather'
import WeatherBadge from '@/components/WeatherBadge'
import { ExposureIcon } from '@/components/ExposureMark'
import { jobExposure, isExposed } from '@/lib/exposure'
import { useBusinessSettings } from '@/pages/SettingsPage'

const MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December']
const DAYS = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat']
/** The first thing the day modal asks. A job on this day is not an event. */
const ADD_JOB = 'Job on this day'

const EVENT_TYPES = ['Quote Visit','Client Meeting','Builder Meeting','Follow Up','Site Visit','Other']
const EVENT_COLORS: Record<string, string> = {
  'Quote Visit':     'bg-blue-100 text-blue-800 border-l-2 border-blue-500',
  'Client Meeting':  'bg-green-100 text-green-800 border-l-2 border-green-500',
  'Builder Meeting': 'bg-purple-100 text-purple-800 border-l-2 border-purple-500',
  'Follow Up':       'bg-amber-100 text-amber-800 border-l-2 border-amber-500',
  'Site Visit':      'bg-teal-100 text-teal-800 border-l-2 border-teal-500',
  'Other':           'bg-gray-100 text-gray-600 border-l-2 border-gray-400',
}
const JOB_SCHEDULED_COLOR = 'bg-blue-100 text-blue-900 border-l-2 border-blue-500 font-medium'
const JOB_ACTIVE_COLOR    = 'bg-green-100 text-green-900 border-l-2 border-green-500 font-medium'
// Work that has been done. Quieter than the live colours, because a finished
// job is a record of where the crew was, not something to plan around.
const JOB_DONE_COLOR      = 'bg-[#f1f0e8] text-[#5f5e5a] border-l-2 border-[#9ca3af]'

function useCalendarEvents() {
  const { user } = useAuth()
  return useQuery({
    queryKey: ['np_calendar_events', user?.id],
    queryFn: async () => {
      const { data, error } = await selectAll('np_calendar_events', user!.id)
      if (error) throw error
      return (data ?? []) as any[]
    },
    enabled: !!user,
  })
}

function useJobs() {
  const { user } = useAuth()
  return useQuery({
        // Its own key: this fetches a few columns, and sharing the full
    // query's key meant whichever loaded last won the cache — rows then
    // arrive somewhere else missing fields it needs. staleTime is five
    // minutes, so that is served rather than refetched.
    queryKey: ['np_jobs', 'calendar', user?.id],
    queryFn: async () => {
      const { data } = await supabase.from('np_jobs').select('id,client,address,status,sched_start,est_days,scheduled_dates,type').eq('user_id', user!.id)
      return (data ?? []) as any[]
    },
    enabled: !!user,
  })
}

function useUpsertEvent() {
  const qc = useQueryClient()
  const { user } = useAuth()
  return useMutation({
    mutationFn: async (ev: any) => {
      const { error } = await supabase.from('np_calendar_events').upsert({ ...ev, user_id: user!.id, updated_at: new Date().toISOString() } as any)
      if (error) throw error
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['np_calendar_events'] }),
  })
}

function useDeleteEvent() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('np_calendar_events').delete().eq('id', id)
      if (error) throw error
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['np_calendar_events'] }),
  })
}

/**
 * Set the days a job is on site.
 *
 * scheduled_dates is the stored list getJobScheduledDates prefers, so writing
 * it is what makes a hand-picked set of days stick. sched_start and est_days
 * are kept in step so the Jobs page agrees with the calendar — and cleared
 * outright when the last day goes, because an empty list falls back to
 * deriving from start + days, which would bring the day straight back.
 */
function useSetJobDates() {
  const qc = useQueryClient()
  const { user } = useAuth()
  return useMutation({
    mutationFn: async ({ jobId, dates }: { jobId: string; dates: string[] }) => {
      const sorted = [...new Set(dates)].filter(Boolean).sort()
      const { error } = await (supabase.from('np_jobs') as any).update({
        scheduled_dates: sorted,
        sched_start: sorted[0] ?? null,
        est_days: sorted.length || null,
        updated_at: new Date().toISOString(),
      }).eq('id', jobId).eq('user_id', user!.id)
      if (error) throw error
    },
    onSuccess: () => invalidateTable(qc, 'np_jobs'),
  })
}

export default function CalendarPage() {
  const { data: events = [] } = useCalendarEvents()
  const { data: jobs = [], isLoading } = useJobs()
  const upsertEvent = useUpsertEvent()
  const deleteEvent = useDeleteEvent()
  const setJobDates = useSetJobDates()
  const { data: biz } = useBusinessSettings()
  const { data: weather = {}, isError: wxError, isLoading: wxLoading } =
    useWeather(biz?.weather_lat, biz?.weather_lon)
  const wxLocated = biz?.weather_lat != null && biz?.weather_lon != null
  const wxDays = Object.keys(weather).length

  const now = new Date()
  const [year, setYear] = useState(now.getFullYear())
  const [month, setMonth] = useState(now.getMonth())
  const [modalOpen, setModalOpen] = useState(false)
  const [selectedDate, setSelectedDate] = useState<string | null>(null)
  const [selectedEvent, setSelectedEvent] = useState<any | null>(null)
  const [form, setForm] = useState<any>({})
  const [saving, setSaving] = useState(false)
  const [panel, setPanel] = useState<{ jobId: string; date: string } | null>(null)
  const [addJobId, setAddJobId] = useState('')
  /** ADD_JOB, or one of EVENT_TYPES. Decides what Save is allowed to write. */
  const [kind, setKind] = useState<string>(ADD_JOB)

  const todayStr = today()

  // ── Calendar grid ────────────────────────────────────────────
  const { cells } = useMemo(() => {
    const firstDay = new Date(year, month, 1).getDay()
    const daysInMonth = new Date(year, month + 1, 0).getDate()
    const daysInPrev = new Date(year, month, 0).getDate()
    const cells: Array<{ date: string; isCurrentMonth: boolean }> = []
    for (let i = firstDay - 1; i >= 0; i--) {
      const d = new Date(year, month - 1, daysInPrev - i)
      cells.push({ date: localDate(d), isCurrentMonth: false })
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const dt = new Date(year, month, d)
      cells.push({ date: localDate(dt), isCurrentMonth: true })
    }
    const remaining = 42 - cells.length
    for (let d = 1; d <= remaining; d++) {
      const dt = new Date(year, month + 1, d)
      cells.push({ date: localDate(dt), isCurrentMonth: false })
    }
    return { cells }
  }, [year, month])

  // ── Items per day ────────────────────────────────────────────
  const itemsByDate = useMemo(() => {
    const map: Record<string, Array<{ type: 'job' | 'event'; label: string; color: string; id: string; data: any; full?: string; done?: boolean }>> = {}
    const add = (date: string, item: any) => {
      if (!map[date]) map[date] = []
      map[date].push(item)
    }
    // Job scheduled dates
    jobs.filter(onCalendar).forEach(j => {
      const done = isDoneJob(j)
      const dates = calendarDates(j, todayStr)
      // Marked per run, not per job. A job that stops for five weeks used to
      // show ▶ in March and ⏹ in April with nothing in between to say it had
      // ever paused — and the pause is exactly what you are looking at a
      // calendar to find.
      const marks = dayMarks(dates)
      dates.forEach(d => {
        const mk = marks.get(d)
        const color = done ? JOB_DONE_COLOR
          : j.status === 'In Progress' ? JOB_ACTIVE_COLOR : JOB_SCHEDULED_COLOR
        const prefix = !mk ? ''
          : mk.jobStart ? '▶ '
          : mk.runStart ? '↻ '   // back on site after a pause
          : mk.jobEnd ? '⏹ '
          : mk.runEnd ? '⏸ '     // last day before the job goes on hold
          : ''
        const pause = !mk ? ''
          : mk.pausedBefore ? `back after ${mk.pausedBefore} day${mk.pausedBefore === 1 ? '' : 's'} on hold`
          : mk.pausedAfter ? `last day before ${mk.pausedAfter} day${mk.pausedAfter === 1 ? '' : 's'} on hold`
          : ''
        // The street, and nothing else. A cell this narrow truncated anything
        // longer, so client and number both read as half a word; the street
        // number and name are what tells you where the crew is going. The job
        // number, the client and the full address are all on the hover and on
        // the panel the chip opens.
        const street = (j.address || '').split(',')[0].trim()
        const label = street || j.client || j.id
        add(d, {
          type: 'job', label: `${prefix}${label}`, color, id: j.id, data: j, done,
          full: [j.id, j.client, j.address, done ? `(${j.status})` : '', pause].filter(Boolean).join(' — '),
        })
      })
    })
    // Calendar events
    events.forEach(ev => {
      add(ev.date, { type: 'event', label: ev.title || ev.color || 'Event', color: EVENT_COLORS[ev.color || 'Other'] || EVENT_COLORS['Other'], id: ev.id, data: ev })
    })
    return map
  }, [jobs, events, todayStr])

  // ── Navigation ────────────────────────────────────────────────
  function prev() { if (month === 0) { setMonth(11); setYear(y => y - 1) } else setMonth(m => m - 1) }
  function next() { if (month === 11) { setMonth(0); setYear(y => y + 1) } else setMonth(m => m + 1) }
  function goToday() { setYear(now.getFullYear()); setMonth(now.getMonth()) }

  // ── Modal ─────────────────────────────────────────────────────
  function addJobDay(jobId: string, date: string) {
    const job = jobs.find(j => j.id === jobId)
    if (!job) return
    const dates = getJobScheduledDates(job)
    if (dates.includes(date)) return
    setJobDates.mutate({ jobId, dates: [...dates, date] })
  }

  function removeJobDay(jobId: string, date: string) {
    const job = jobs.find(j => j.id === jobId)
    if (!job) return
    const dates = getJobScheduledDates(job).filter(d => d !== date)
    const label = `${job.id}${job.client ? ` — ${job.client}` : ''}`
    const ask = dates.length
      ? `Take ${label} off ${fmtDate(date)}?`
      : `${fmtDate(date)} is the only day ${label} is scheduled. Remove it and leave the job unscheduled?`
    if (!confirm(ask)) return
    setJobDates.mutate({ jobId, dates })
  }

  function openCell(date: string) {
    setAddJobId('')
    setKind(ADD_JOB)
    setSelectedDate(date)
    setSelectedEvent(null)
    // No colour is pre-set any more: 'Other' here was what the phantom events
    // were saved as.
    setForm({ date })
    setModalOpen(true)
  }

  function openEvent(ev: any, e: React.MouseEvent) {
    e.stopPropagation()
    setSelectedEvent(ev)
    setKind(EVENT_TYPES.includes(ev.color) ? ev.color : 'Other')
    setForm({ ...ev })
    setSelectedDate(ev.date)
    setModalOpen(true)
  }

  const ef = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setForm((prev: any) => ({ ...prev, [k]: e.target.value }))

  /**
   * The bug this fixes: picking a job scheduled it straight away, but the
   * modal stayed open and Save was the only obvious way to finish — so Save
   * then wrote a second, titleless event of type Other against the same day.
   * Save now refuses to write anything unless an event type was chosen, and
   * on the job path the footer says Done and writes nothing at all.
   */
  const isJob = kind === ADD_JOB

  async function saveEvent() {
    if (kind === ADD_JOB) { setModalOpen(false); return }
    setSaving(true)
    try {
      await upsertEvent.mutateAsync({
        ...form,
        color: kind,
        id: selectedEvent?.id || genId('ev'),
        created_at: form.created_at || new Date().toISOString(),
      })
      setModalOpen(false)
    } finally { setSaving(false) }
  }

  async function handleDeleteEvent() {
    if (!selectedEvent?.id || !confirm('Delete this event?')) return
    await deleteEvent.mutateAsync(selectedEvent.id)
    setModalOpen(false)
  }

  return (
    <div className="min-h-full flex flex-col p-3 sm:p-6">
      {/* Header */}
      <div className="flex items-center justify-between mb-4 shrink-0">
        <h1 className="text-lg font-bold text-gray-900">Calendar</h1>
        <div className="flex items-center gap-2">
          <button onClick={goToday} className="text-xs px-3 py-1.5 rounded-lg bg-gray-50 text-gray-600 hover:text-gray-900 transition-colors">Today</button>
          <button onClick={prev} className="p-1.5 rounded-lg bg-gray-50 text-gray-500 hover:text-gray-900 transition-colors"><ChevronLeft size={16} /></button>
          <span className="text-sm font-semibold text-gray-900 w-36 text-center">{MONTHS[month]} {year}</span>
          <button onClick={next} className="p-1.5 rounded-lg bg-gray-50 text-gray-500 hover:text-gray-900 transition-colors"><ChevronRight size={16} /></button>
          <button onClick={() => { setForm({ date: todayStr }); setKind('Quote Visit'); setSelectedEvent(null); setSelectedDate(todayStr); setModalOpen(true) }}
            className="flex items-center gap-1.5 bg-blue-600 hover:bg-blue-700 text-gray-900 font-semibold text-sm px-3 py-1.5 rounded-lg transition-colors ml-2">
            <Plus size={14} /> Add event
          </button>
        </div>
      </div>

      {/* Legend */}
      <div className="flex gap-3 mb-3 flex-wrap shrink-0">
        <div className="flex items-center gap-1.5 text-xs text-gray-500"><div className="w-3 h-3 rounded-sm bg-blue-600/50 border-l-2 border-blue-500" />Scheduled job</div>
        <div className="flex items-center gap-1.5 text-xs text-gray-500"><div className="w-3 h-3 rounded-sm bg-green-600/50 border-l-2 border-green-500" />Active job</div>
        {Object.entries(EVENT_COLORS).slice(0, 3).map(([k, v]) => (
          <div key={k} className="flex items-center gap-1.5 text-xs text-gray-500">
            <div className={`w-3 h-3 rounded-sm ${v.split(' ')[0]}`} />{k}
          </div>
        ))}
        {/* Why there is or is not a forecast. Without this the three failure
            states all look like an ordinary calendar. */}
        <div className="flex items-center gap-1.5 text-xs ml-auto">
          {!wxLocated ? (
            <Link to="/settings" className="flex items-center gap-1 text-amber-700 hover:underline">
              <CloudOff size={13} /> No weather location set — add one in Settings
            </Link>
          ) : wxLoading ? (
            <span className="flex items-center gap-1 text-gray-500"><Loader2 size={13} className="animate-spin" /> Loading forecast…</span>
          ) : wxError || !wxDays ? (
            <span className="flex items-center gap-1 text-amber-700" title="Open-Meteo could not be reached. The calendar is unaffected.">
              <CloudOff size={13} /> Forecast unavailable
            </span>
          ) : (
            <span className="flex items-center gap-1 text-gray-500"
              title={`Open-Meteo, ${wxDays} days ahead. Days beyond that show no icon.`}>
              <CloudSun size={13} /> {biz?.weather_location || 'Forecast'} · {wxDays} days
            </span>
          )}
        </div>
      </div>

      {/* Grid header */}
      <div className="grid grid-cols-7 gap-1 mb-1 shrink-0">
        {DAYS.map(d => (
          <div key={d} className="text-center text-xs font-semibold text-gray-500 py-1">{d}</div>
        ))}
      </div>

      {/* Grid */}
      {isLoading
        ? <div className="flex-1 flex items-center justify-center"><Loader2 size={20} className="animate-spin text-blue-600" /></div>
        : (
          <div className="grid grid-cols-7 gap-1 auto-rows-[minmax(88px,auto)]">
            {cells.map(({ date, isCurrentMonth }) => {
              const items = itemsByDate[date] || []
              const isToday = date === todayStr
              const wx = weather[date]
              // Rain only matters where there is work it can actually stop:
              // 20mm over a cabinet respray costs nothing.
              const atRisk = items.some(it => it.type === 'job' && isExposed(jobExposure(it.data)))
              const rainedOn = atRisk && !!wx && isWet(wx)
              return (
                <div key={date} onClick={() => openCell(date)}
                  className={`rounded-lg p-1.5 cursor-pointer flex flex-col transition-colors
                    ${isCurrentMonth
                      ? rainedOn ? 'bg-amber-50 hover:bg-amber-100' : 'bg-white hover:bg-gray-50'
                      : 'bg-white/40 opacity-50 hover:opacity-70'}
                    ${isToday ? 'ring-2 ring-blue-500'
                      : rainedOn ? 'border border-amber-300' : 'border border-gray-200'}`}>
                  <div className={`flex items-center justify-between gap-1 text-xs font-medium mb-1 ${isToday ? 'text-blue-600' : isCurrentMonth ? 'text-gray-600' : 'text-gray-600'}`}>
                    <span>{parseLocal(date).getDate()}</span>
                    <WeatherBadge wx={wx} booked={atRisk} />
                  </div>
                  {/* Every item shows: a day with a job and two quote visits was
                      being cut off at three with no way to reach the rest. The
                      row grows to fit, and only a truly packed day scrolls. */}
                  <div className="space-y-0.5 max-h-44 overflow-y-auto">
                    {items.map((item, i) => (
                      <div key={i}
                        className={`group flex items-center gap-1 text-[10px] px-1 py-0.5 rounded leading-tight ${item.color}`}>
                        {item.type === 'job' && <ExposureIcon job={item.data} />}
                        <span className="flex-1 truncate cursor-pointer"
                          onClick={item.type === 'event'
                            ? (e) => openEvent(item.data, e)
                            : (e) => { e.stopPropagation(); setPanel({ jobId: item.data.id, date }) }}
                          title={item.type === 'event' ? undefined : `${item.full} · click to assign crew`}>
                          {item.label}
                        </span>
                        {item.type === 'job' && (
                          <button
                            onClick={(e) => { e.stopPropagation(); removeJobDay(item.data.id, date) }}
                            title="Take this job off this day"
                            className="shrink-0 opacity-0 group-hover:opacity-70 hover:!opacity-100 focus:opacity-100">
                            <X size={10} />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )
            })}
          </div>
        )
      }

      {/* Event modal */}
      <JobDayPanel
        jobId={panel?.jobId ?? null}
        date={panel?.date ?? null}
        onClose={() => setPanel(null)}
      />

      <Modal open={modalOpen} onClose={() => setModalOpen(false)}
        title={selectedEvent ? 'Edit event' : `${fmtDate(selectedDate || '')}`}>
        <div className="space-y-3">
          {/* First, because it decides what the rest of the modal is for. */}
          <Select label="What are you adding?" value={kind} onChange={e => setKind(e.target.value)}
            options={selectedEvent ? EVENT_TYPES : [ADD_JOB, ...EVENT_TYPES]} />

          {!isJob && (
            <>
              <Input label="Title" value={form.title || ''} onChange={ef('title')}
                placeholder={kind === 'Quote Visit' ? 'e.g. Quote visit — Smith' : `e.g. ${kind}`} />
              <div className="grid grid-cols-2 gap-3">
                <Input label="Date" type="date" value={form.date || ''} onChange={ef('date')} />
                <Input label="Time" type="time" value={form.time || ''} onChange={ef('time')} />
              </div>
              <Input label="End date (optional)" type="date" value={form.end_date || ''} onChange={ef('end_date')} />
              <TextArea label="Notes" value={form.notes || ''} onChange={ef('notes')} />
            </>
          )}
        </div>

        {/* Only on the job path. It used to sit below the event fields, which
            is how one trip through this modal could create both. */}
        {isJob && !selectedEvent && selectedDate && (
          <div className="mt-4">
            <div className="text-[13px] font-bold mb-2">Jobs on {fmtDate(selectedDate)}</div>
            {(itemsByDate[selectedDate] ?? []).filter(i => i.type === 'job').length === 0 ? (
              <div className="text-[11px] text-[#666] mb-2">None scheduled.</div>
            ) : (
              <div className="flex flex-col gap-1 mb-2">
                {(itemsByDate[selectedDate] ?? []).filter(i => i.type === 'job').map(i => (
                  <div key={i.id} className="flex items-center gap-2 bg-[#f5f4f0] rounded-lg px-2.5 py-1.5">
                    <span className="flex-1 text-[12px] truncate"
                      title={[i.data.id, i.data.client, i.data.address].filter(Boolean).join(' — ')}>
                      {(i.data.address || '').split(',')[0] || i.data.client || i.data.id}
                      <span className="text-[#666]"> · {i.data.id}</span>
                    </span>
                    {i.done
                      ? <span className="text-[11px] text-[#666] whitespace-nowrap">{i.data.status}</span>
                      : <button onClick={() => removeJobDay(i.data.id, selectedDate)}
                          className="text-[#c0392b] text-[11px] hover:underline">Remove</button>}
                  </div>
                ))}
              </div>
            )}
            <JobPicker
              jobs={jobs.filter(j => !getJobScheduledDates(j).includes(selectedDate))}
              value={addJobId}
              label="Add a job to this day"
              allowNone={false}
              onChange={id => { if (id) { addJobDay(id, selectedDate); setAddJobId('') } }}
            />
          </div>
        )}
        <div className="flex justify-between mt-5 pt-4 border-t border-gray-200">
          <div>{selectedEvent && <button onClick={handleDeleteEvent} className="flex items-center gap-1.5 text-sm text-red-400 hover:text-red-300"><Trash2 size={14} /> Delete</button>}</div>
          <div className="flex gap-2">
            {!isJob && (
              <button onClick={() => setModalOpen(false)} className="text-sm px-4 py-2 rounded-lg bg-gray-50 text-gray-500 hover:text-gray-900">Cancel</button>
            )}
            <button onClick={saveEvent} disabled={saving || (!isJob && !(form.title || '').trim())}
              title={!isJob && !(form.title || '').trim() ? 'Give the event a title first' : undefined}
              className="flex items-center gap-1.5 text-sm px-5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold disabled:opacity-50">
              {saving && <Loader2 size={13} className="animate-spin" />}
              {isJob ? 'Done' : 'Save'}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
