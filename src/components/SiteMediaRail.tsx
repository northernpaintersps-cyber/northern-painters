// The site visit, beside the quote.
//
// Planning the labour means remembering the site: how high the eaves are, how
// far the scaffold has to run, what state the weatherboards are in. That
// evidence was in a scope panel you had to leave the pricing to open, so it
// was consulted once and then worked from memory.
//
// Here it stays put. The rail is sticky beside the input steps, so scrolling
// down to the labour and hours keeps the photographs and the walk-through
// video in view next to the field being filled in — which is the moment the
// question is actually being asked.
//
// Swipe, drag or arrow between stills; videos play where they are. One at a
// time and large rather than a grid of thumbnails, because the point is to
// look at the thing, not to find it.

import { useEffect, useRef, useState } from 'react'
import {
  ChevronLeft, ChevronRight, Camera, Play, Maximize2, X, Image as ImageIcon,
  FileText, ExternalLink,
} from 'lucide-react'
import {
  isPdf, isVideo, kindOf, mediaSummary, stepIndex, swipeDir, type MediaLike,
} from '@/lib/siteMedia'
import { photoNoteText } from '@/lib/photoStore'

export interface RailItem extends MediaLike {
  id: string
  data: string
  tag?: string
  source?: 'visit' | 'upload'
  /** The dictated note, sorted into headings where the sort has run. */
  voice?: string
  prep?: string
  access?: string
  painting?: string
}

interface Props {
  items: RailItem[]
  /** Omitted where the rail is read-only. */
  onAdd?: (files: FileList | null) => void
  /** Remembered per browser, so a rail somebody closed stays closed. */
  storageKey?: string
  /** Shorter stage, for the phone where it sits inside a step. */
  compact?: boolean
}

const read = (k?: string): boolean => {
  if (!k) return true
  try { return localStorage.getItem(k) !== 'closed' } catch { return true }
}

export default function SiteMediaRail({ items, onAdd, storageKey, compact }: Props) {
  const [i, setI] = useState(0)
  const [open, setOpen] = useState(() => read(storageKey))
  const [full, setFull] = useState(false)
  const drag = useRef<{ x: number; y: number } | null>(null)

  const n = items.length
  const at = Math.min(i, Math.max(0, n - 1))
  const item = items[at]

  // A photo deleted or a visit loaded late leaves the index past the end.
  useEffect(() => { if (i >= n) setI(0) }, [n, i])

  const go = (by: number) => setI(x => stepIndex(x, n, by))

  const setOpenKept = (v: boolean) => {
    setOpen(v)
    try { if (storageKey) localStorage.setItem(storageKey, v ? 'open' : 'closed') } catch { /* private window */ }
  }

  // Arrow keys only while the full view is up: bound on the page they would
  // fight every number field in the quote.
  useEffect(() => {
    if (!full) return
    const h = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') go(1)
      else if (e.key === 'ArrowLeft') go(-1)
      else if (e.key === 'Escape') setFull(false)
    }
    document.addEventListener('keydown', h)
    return () => document.removeEventListener('keydown', h)
  }, [full, n])

  const onDown = (e: React.PointerEvent) => {
    // Not on a video or a plan: dragging there belongs to the scrub bar and
    // to the PDF viewer's own scroll.
    if (item && kindOf(item) !== 'photo') return
    drag.current = { x: e.clientX, y: e.clientY }
  }
  const onUp = (e: React.PointerEvent) => {
    const from = drag.current
    drag.current = null
    if (!from) return
    const dir = swipeDir(e.clientX - from.x, e.clientY - from.y)
    if (dir) go(dir)
  }

  const addInput = onAdd && (
    <label title="Add photos or video"
      className="flex items-center gap-1 px-2 py-1 text-[11px] bg-white border border-black/20 rounded-lg hover:bg-[#f5f4f0] cursor-pointer">
      <Camera size={11} /> Add
      <input type="file" accept="image/*,video/*,application/pdf" multiple className="hidden"
        onChange={e => { onAdd(e.target.files); e.target.value = '' }} />
    </label>
  )

  if (!n) {
    return (
      <div className="border border-black/10 rounded-xl bg-white px-3 py-2.5 flex items-center gap-2">
        <ImageIcon size={13} className="text-[#999]" />
        <span className="text-[11px] text-[#666] flex-1">No site photos, video or plans on this quote.</span>
        {addInput}
      </div>
    )
  }

  const stage = (big: boolean) => (
    <div
      onPointerDown={onDown} onPointerUp={onUp}
      className={`relative bg-black rounded-lg overflow-hidden flex items-center justify-center select-none ${
        big ? 'h-[80vh]'
          : isPdf(item) ? (compact ? 'h-[280px]' : 'h-[420px]')
          : compact ? 'h-[180px]' : 'h-[260px]'}`}>
      {isPdf(item) ? (
        // The browser's own PDF viewer: it already scrolls, zooms and pages,
        // and a plan is read that way rather than swiped through.
        <iframe key={item.id} src={item.data} title={item.label ?? 'Plan'}
          className="w-full h-full bg-white" />
      ) : isVideo(item) ? (
        // Keyed by id so moving on unmounts the player, which is what stops
        // the sound of a video you have swiped away from.
        <video key={item.id} src={item.data} controls playsInline preload="metadata"
          className="max-h-full max-w-full" />
      ) : (
        <img src={item.data} alt={item.label ?? 'Site photo'} draggable={false}
          className="max-h-full max-w-full object-contain" />
      )}

      {n > 1 && (
        <>
          <button onClick={() => go(-1)} aria-label="Previous"
            className="absolute left-1 top-1/2 -translate-y-1/2 p-1.5 rounded-full bg-black/45 text-white hover:bg-black/70">
            <ChevronLeft size={16} />
          </button>
          <button onClick={() => go(1)} aria-label="Next"
            className="absolute right-1 top-1/2 -translate-y-1/2 p-1.5 rounded-full bg-black/45 text-white hover:bg-black/70">
            <ChevronRight size={16} />
          </button>
        </>
      )}

      <span className="absolute top-1 left-1.5 text-[10px] font-semibold text-white bg-black/50 rounded px-1.5 py-0.5">
        {at + 1} / {n}{isVideo(item) ? ' · video' : isPdf(item) ? ' · plan' : ''}
      </span>

      {isPdf(item) && (
        <a href={item.data} target="_blank" rel="noreferrer" title="Open in a new tab"
          className="absolute bottom-1 right-1 p-1 rounded bg-black/45 text-white hover:bg-black/70">
          <ExternalLink size={13} />
        </a>
      )}

      {!big && (
        <button onClick={() => setFull(true)} aria-label="Full size"
          className="absolute top-1 right-1 p-1 rounded bg-black/45 text-white hover:bg-black/70">
          <Maximize2 size={13} />
        </button>
      )}
    </div>
  )

  const note = item ? photoNoteText(item) : ''

  return (
    <>
      <div className="border border-black/10 rounded-xl bg-white overflow-hidden">
        <div className="flex items-center gap-2 px-2.5 py-1.5 bg-[#f5f4f0] border-b border-black/10">
          <span className="text-[11px] font-bold text-[#166534] flex items-center gap-1.5">
            <Camera size={12} /> Site visit
          </span>
          <span className="text-[10px] text-[#666]">{mediaSummary(items)}</span>
          <span className="flex-1" />
          {addInput}
          <button onClick={() => setOpenKept(!open)} className="text-[10px] text-[#666] hover:text-black">
            {open ? '▴ Hide' : '▾ Show'}
          </button>
        </div>

        {open && (
          <div className="p-2">
            {stage(false)}

            {(item?.label || note || item?.tag) && (
              <div className="mt-1.5 px-0.5">
                {item?.tag && (
                  <span className="text-[10px] font-semibold text-[#1e40af] bg-[#dbeafe] rounded px-1.5 py-0.5 mr-1.5">
                    {item.tag}
                  </span>
                )}
                {item?.label && <span className="text-[11px] font-semibold text-gray-900">{item.label}</span>}
                {note && note !== item?.label && (
                  <div className="text-[11px] text-[#555] mt-0.5 leading-snug">{note}</div>
                )}
              </div>
            )}

            {n > 1 && (
              <div className="flex gap-1 mt-2 overflow-x-auto pb-0.5">
                {items.map((m, k) => (
                  <button key={m.id} onClick={() => setI(k)} title={m.label ?? `Item ${k + 1}`}
                    className={`relative shrink-0 w-11 h-11 rounded overflow-hidden border-2 ${
                      k === at ? 'border-[#166534]' : 'border-transparent opacity-70 hover:opacity-100'}`}>
                    {kindOf(m) === 'video' ? (
                      <span className="w-full h-full flex items-center justify-center bg-[#1f2937] text-white">
                        <Play size={13} />
                      </span>
                    ) : kindOf(m) === 'pdf' ? (
                      <span className="w-full h-full flex items-center justify-center bg-[#7f1d1d] text-white">
                        <FileText size={13} />
                      </span>
                    ) : (
                      <img src={m.data} alt="" className="w-full h-full object-cover" />
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {full && (
        <div className="fixed inset-0 z-50 flex flex-col bg-black/90 p-3">
          <div className="flex items-center gap-2 mb-2">
            <span className="text-[12px] text-white/90 flex-1 truncate">
              {item?.label ?? 'Site visit'} — {at + 1} of {n}
            </span>
            <button onClick={() => setFull(false)} className="p-1.5 rounded bg-white/15 text-white hover:bg-white/25">
              <X size={16} />
            </button>
          </div>
          {stage(true)}
          {note && <div className="text-[12px] text-white/80 mt-2 max-w-3xl">{note}</div>}
        </div>
      )}
    </>
  )
}
