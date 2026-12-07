// What the site visit found, beside the quote it became.
//
// The visit's measurements and its notes travel to the builder flattened —
// rooms become one wall area, every dictated note becomes one paragraph — so
// by the time the labour is being planned, the detail that was recorded on
// site is only in the estimator's memory of a walk they did last week.
//
// This shows it as it was written: room by room with its measurements, its
// condition and what was said about it, and every note kept separate with
// the photo or the recording it came from named.
//
// Read-only on purpose. It is the record of what was seen; the quote is the
// argument built on top of it, and editing one through the other would leave
// neither trustworthy.

import { useState } from 'react'
import { ClipboardList, MapPin, Ruler, StickyNote, Mic, Camera } from 'lucide-react'
import { areaDims, type VisitSummary } from '@/lib/visitSummary'
import { SV_TAG_BG } from '@/lib/siteVisitData'

const COND_BG: Record<string, string> = {
  Poor: '#fee2e2', Fair: '#fef3c7', Good: '#dcfce7', New: '#dbeafe',
}

const FROM_ICON = {
  visit: ClipboardList,
  voice: Mic,
  photo: Camera,
} as const

interface Props {
  visit: VisitSummary
  /** Remembered per browser, so somebody who works with it shut keeps it shut. */
  storageKey?: string
}

const read = (k?: string): boolean => {
  if (!k) return true
  try { return localStorage.getItem(k) !== 'closed' } catch { return true }
}

export default function VisitInfoPanel({ visit, storageKey }: Props) {
  const [open, setOpen] = useState(() => read(storageKey))

  if (visit.empty) return null

  const toggle = () => {
    const v = !open
    setOpen(v)
    try { if (storageKey) localStorage.setItem(storageKey, v ? 'open' : 'closed') } catch { /* private window */ }
  }

  return (
    <div className="border border-black/10 rounded-xl bg-white overflow-hidden">
      <button onClick={toggle}
        className="w-full flex items-center gap-2 px-2.5 py-1.5 bg-[#f5f4f0] border-b border-black/10 text-left">
        <span className="text-[11px] font-bold text-[#166534] flex items-center gap-1.5">
          <ClipboardList size={12} /> Site visit
        </span>
        <span className="text-[10px] text-[#666]">
          {[
            visit.date,
            visit.areas.length ? `${visit.areas.length} area${visit.areas.length === 1 ? '' : 's'}` : '',
            visit.totalSqm ? `${visit.totalSqm} m² floor` : '',
            visit.notes.length ? `${visit.notes.length} note${visit.notes.length === 1 ? '' : 's'}` : '',
          ].filter(Boolean).join(' · ')}
        </span>
        <span className="flex-1" />
        <span className="text-[10px] text-[#666]">{open ? '▴ Hide' : '▾ Show'}</span>
      </button>

      {open && (
        <div className="max-h-[42vh] overflow-y-auto">
          {(visit.address || visit.jobType) && (
            <div className="px-2.5 py-1.5 border-b border-black/[0.06] flex items-center gap-1.5 flex-wrap">
              {visit.address && (
                <span className="text-[11px] text-gray-900 flex items-center gap-1">
                  <MapPin size={11} className="text-[#666]" /> {visit.address}
                </span>
              )}
              {visit.jobType && (
                <span className="text-[10px] font-semibold text-[#1e40af] bg-[#dbeafe] rounded px-1.5 py-0.5">
                  {visit.jobType}
                </span>
              )}
            </div>
          )}

          {visit.areas.length > 0 && (
            <div className="px-2.5 py-2 border-b border-black/[0.06]">
              <div className="text-[10px] font-bold uppercase tracking-wide text-[#555] mb-1.5 flex items-center gap-1">
                <Ruler size={10} /> Areas measured
              </div>
              <div className="flex flex-col gap-1">
                {visit.areas.map(a => (
                  <div key={a.id} className="rounded-lg bg-[#fafaf8] border border-black/[0.08] px-2 py-1.5">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-[11px] font-bold text-gray-900">{a.name}</span>
                      {areaDims(a) && <span className="text-[10px] text-[#666]">{areaDims(a)}</span>}
                      {a.sqm > 0 && <span className="text-[10px] text-[#666]">· {a.sqm} m²</span>}
                      {a.condition && (
                        <span className="text-[10px] font-semibold rounded px-1.5 py-0.5"
                          style={{ background: COND_BG[a.condition] ?? '#f5f4f0', color: '#333' }}>
                          {a.condition}
                        </span>
                      )}
                    </div>
                    {a.prep && (
                      <div className="text-[11px] text-[#92400e] mt-0.5 leading-snug">
                        <span className="font-semibold">Prep:</span> {a.prep}
                      </div>
                    )}
                    {a.notes && (
                      <div className="text-[11px] text-[#555] mt-0.5 leading-snug">{a.notes}</div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {visit.notes.length > 0 && (
            <div className="px-2.5 py-2">
              <div className="text-[10px] font-bold uppercase tracking-wide text-[#555] mb-1.5 flex items-center gap-1">
                <StickyNote size={10} /> What was said on site
              </div>
              <div className="flex flex-col gap-1.5">
                {visit.notes.map(n => {
                  const Icon = FROM_ICON[n.from]
                  return (
                    <div key={n.id} className="rounded-lg px-2 py-1.5"
                      style={{ background: n.from === 'photo' ? (SV_TAG_BG.reference ?? '#f5f4f0') : '#fafaf8' }}>
                      <div className="flex items-center gap-1 text-[10px] font-semibold text-[#555]">
                        <Icon size={10} /> {n.title}
                      </div>
                      <div className="text-[11px] text-gray-900 mt-0.5 leading-snug whitespace-pre-wrap">{n.text}</div>
                    </div>
                  )
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
