// Site visit media: photographs and video, told apart.
//
// A still shows you what a surface looks like. A thirty-second walk-through
// shows you the things a still cannot — how far the scaffold has to run, where
// the ground falls away, how much furniture there is to move. Both are
// evidence, and both are wanted beside the quote while the job is planned.
//
// Everything stored before videos existed is a photograph with no `kind` on
// it, so the kind is worked out rather than required: from what was recorded,
// else the mime type, else the file extension. A video silently treated as an
// image renders as a broken box, and a photo treated as a video as a player
// that will not play — so this is worth getting right in one place.
//
// Pure — no React, no Supabase — so it can be checked without logging in.

export type MediaKind = 'photo' | 'video' | 'pdf'

/** What a phone or a camera actually produces. */
const VIDEO_EXT = ['mp4', 'mov', 'm4v', 'webm', 'avi', '3gp', 'mkv', 'qt']

/**
 * Videos are not shrunk — there is no cheap way to re-encode one in a browser
 * — so this is the real limit on what can be uploaded, and the bucket is set
 * to match it. A walk-through at phone quality is a few MB a minute.
 */
export const MAX_VIDEO_BYTES = 50 * 1024 * 1024

export interface MediaLike {
  kind?: MediaKind
  mime?: string
  path?: string
  label?: string
  data?: string
}

export const extOf = (name: string): string => {
  const base = (name ?? '').split(/[?#]/)[0]
  const dot = base.lastIndexOf('.')
  return dot < 0 ? '' : base.slice(dot + 1).toLowerCase()
}

/**
 * Photo, video or PDF. Recorded kind wins; then the mime type, which is what the
 * browser told us at upload; then the extension, which is all a legacy row
 * has. Anything unrecognised is a photo, because that is what every row
 * written before this existed is.
 */
export function kindOf(m: MediaLike): MediaKind {
  if (m.kind === 'video' || m.kind === 'photo') return m.kind
  const mime = (m.mime ?? '').toLowerCase()
  if (mime.startsWith('video/')) return 'video'
  if (mime.startsWith('image/')) return 'photo'
  if (mime === 'application/pdf') return 'pdf'
  if (m.data?.startsWith('data:video/')) return 'video'
  if (m.data?.startsWith('data:image/')) return 'photo'
  if (m.data?.startsWith('data:application/pdf')) return 'pdf'
  const ext = extOf(m.path ?? m.label ?? '')
  if (ext === 'pdf') return 'pdf'
  return VIDEO_EXT.includes(ext) ? 'video' : 'photo'
}

export const isVideo = (m: MediaLike): boolean => kindOf(m) === 'video'
export const isPdf = (m: MediaLike): boolean => kindOf(m) === 'pdf'

/** The kind of a file being picked, before anything is stored. */
export const kindOfFile = (f: { type?: string; name?: string }): MediaKind =>
  kindOf({ mime: f.type, label: f.name })

/**
 * The extension a file is stored under. Photos are re-encoded to JPEG on the
 * way up, so they are always `.jpg`; a video is stored as it came, because its
 * container is the only thing that says how to play it.
 */
export function storedExt(f: { type?: string; name?: string }): string {
  const kind = kindOfFile(f)
  if (kind === 'photo') return 'jpg'
  if (kind === 'pdf') return 'pdf'
  const ext = extOf(f.name ?? '')
  if (VIDEO_EXT.includes(ext)) return ext === 'qt' ? 'mov' : ext
  const sub = (f.type ?? '').toLowerCase().split('/')[1] ?? ''
  return VIDEO_EXT.includes(sub) ? sub : 'mp4'
}

/** Why a file cannot be uploaded, or '' when it can. */
export function mediaProblem(f: { type?: string; name?: string; size?: number }): string {
  if (kindOfFile(f) === 'video' && (f.size ?? 0) > MAX_VIDEO_BYTES) {
    const mb = Math.round((f.size ?? 0) / (1024 * 1024))
    return `${f.name ?? 'That video'} is ${mb} MB — too big to upload. `
      + `Trim it to under ${Math.round(MAX_VIDEO_BYTES / (1024 * 1024))} MB and try again.`
  }
  return ''
}

/**
 * Only the stills, for anything that reads the media rather than shows it.
 *
 * The scope pass sends site photographs to the model, which cannot watch a
 * video: passing one through would spend the upload on bytes it rejects.
 */
export const photosOnly = <T extends MediaLike>(items: T[]): T[] =>
  (items ?? []).filter(m => kindOf(m) === 'photo')

export const countMedia = (items: MediaLike[]) => {
  const all = items ?? []
  const videos = all.filter(isVideo).length
  const pdfs = all.filter(isPdf).length
  return { photos: all.length - videos - pdfs, videos, pdfs, total: all.length }
}

/** "8 photos · 2 videos · 1 plan", for a collapsed rail that says what it holds. */
export function mediaSummary(items: MediaLike[]): string {
  const { photos, videos, pdfs } = countMedia(items)
  const bits: string[] = []
  if (photos) bits.push(`${photos} photo${photos === 1 ? '' : 's'}`)
  if (videos) bits.push(`${videos} video${videos === 1 ? '' : 's'}`)
  if (pdfs) bits.push(`${pdfs} plan${pdfs === 1 ? '' : 's'}`)
  return bits.join(' · ') || 'nothing yet'
}

/** Wrap around, so swiping past the last one returns to the first. */
export const stepIndex = (i: number, n: number, by: number): number =>
  n <= 0 ? 0 : (((i + by) % n) + n) % n

/** A swipe worth acting on: sideways, far enough, and not a scroll. */
export function swipeDir(dx: number, dy: number, min = 40): -1 | 0 | 1 {
  if (Math.abs(dx) < min || Math.abs(dx) < Math.abs(dy)) return 0
  return dx < 0 ? 1 : -1
}
