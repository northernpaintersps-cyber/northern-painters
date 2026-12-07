// The site visit, as something to read while the quote is built.
//
// Everything the visit recorded already travels to the quote, but flattened:
// the areas become a wall area, the dictated notes become one paragraph in a
// textarea, and the conditions and access notes are carried only as far as
// the AI prompt. By step 4 the estimator is pricing from memory of a site
// they walked a week ago.
//
// This reads the stored visit back into the shape it was written in — room by
// room, with its measurements, its condition and what was said about it — so
// the right-hand side of the builder can show the visit rather than a summary
// of it.
//
// Pure — no React, no Supabase — so what a visit turns into can be checked
// without logging in.

import { photoNoteText } from './photoStore'

export interface VisitArea {
  id: string
  name: string
  condition: string
  prep: string
  notes: string
  /** Metres. Zero where it was not measured. */
  l: number
  w: number
  h: number
  /** Floor area, where there is enough to work it out. */
  sqm: number
}

export interface VisitNote {
  id: string
  /** 'Voice note 2', or the photo's caption. */
  title: string
  text: string
  from: 'visit' | 'voice' | 'photo'
}

export interface VisitSummary {
  date: string
  client: string
  address: string
  jobType: string
  status: string
  areas: VisitArea[]
  notes: VisitNote[]
  /** Metres of floor across every measured area. */
  totalSqm: number
  /** Nothing was recorded but the client's name. */
  empty: boolean
}

const num = (v: unknown): number => {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? ''))
  return Number.isFinite(n) && n > 0 ? n : 0
}

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')

/** Round to a sensible number of places for a measurement. */
const r1 = (n: number): number => Math.round(n * 10) / 10

/**
 * The visit's own notes blob, which is `JSON.stringify(state)` with the
 * photos emptied out. A row written by hand, or by a version that stored
 * something else, must not take the panel down with it.
 */
export function parseVisitState(raw: unknown): Record<string, any> {
  if (raw && typeof raw === 'object') return raw as Record<string, any>
  if (typeof raw !== 'string') return {}
  try {
    const v = JSON.parse(raw)
    return v && typeof v === 'object' ? v : {}
  } catch { return {} }
}

/**
 * A visit row — its `notes` blob and its `photos` column — as something to
 * show. The photos stay where they are: they are the rail's, not this panel's.
 */
export function visitSummary(row: {
  date?: string
  notes?: unknown
  photos?: any[]
} | null | undefined): VisitSummary {
  const s = parseVisitState(row?.notes)
  const photos: any[] = Array.isArray(row?.photos) ? row!.photos! : []

  const areas: VisitArea[] = (Array.isArray(s.areas) ? s.areas : []).map((a: any, i: number) => {
    const l = num(a?.l), w = num(a?.w), h = num(a?.h)
    return {
      id: str(a?.id) || `area-${i}`,
      name: str(a?.name) || `Area ${i + 1}`,
      condition: str(a?.condition),
      prep: str(a?.prep),
      notes: str(a?.notes),
      l, w, h,
      sqm: r1(l * w),
    }
  })

  const notes: VisitNote[] = []
  const general = str(s.notes)
  if (general) notes.push({ id: 'visit-notes', title: 'Visit notes', text: general, from: 'visit' })

  ;(Array.isArray(s.voiceNotes) ? s.voiceNotes : []).forEach((v: any, i: number) => {
    const text = str(v?.text)
    if (text) notes.push({ id: str(v?.id) || `voice-${i}`, title: `Voice note ${i + 1}`, text, from: 'voice' })
  })

  // A photo's dictated note is often the only place the access or the prep
  // was described, and it is lost in the rail, where there is room for a
  // caption and not a paragraph.
  photos.forEach((p: any, i: number) => {
    const text = photoNoteText(p ?? {})
    const caption = str(p?.label)
    if (text && text !== caption) {
      notes.push({
        id: str(p?.id) || `photo-${i}`,
        title: caption || `Photo ${i + 1}`,
        text,
        from: 'photo',
      })
    }
  })

  const totalSqm = r1(areas.reduce((t, a) => t + a.sqm, 0))

  return {
    date: str(row?.date) || str(s.date),
    client: str(s.client),
    address: str(s.address),
    jobType: str(s.jobType),
    status: str(s.status),
    areas, notes, totalSqm,
    empty: !areas.length && !notes.length,
  }
}

/** "4.2 × 3.0 × 2.4m", or what was measured of it. */
export function areaDims(a: VisitArea): string {
  const parts = [a.l, a.w].filter(n => n > 0).map(r1)
  const base = parts.length === 2 ? `${parts[0]} × ${parts[1]}` : parts.length === 1 ? `${parts[0]}` : ''
  if (!base) return a.h > 0 ? `${r1(a.h)}m high` : ''
  return a.h > 0 ? `${base} × ${r1(a.h)}m` : `${base}m`
}
