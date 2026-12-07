import { useState, useEffect, useRef } from 'react'
import { SV_CONDITIONS, SV_PHOTO_TAGS, SV_TAG_BG, SV_TAG_FG } from '@/lib/siteVisitData'
import { emptySubstrates, normaliseSubstrates, type SubEntry } from '@/lib/substrates'
import SubstratePicker from '@/components/SubstratePicker'
import JobPicker from '@/components/JobPicker'
import DrivePickerButton from '@/components/DrivePickerButton'
import { genId, today } from '@/lib/utils'
import {
  ArrowLeft, Save, Check, Plus, Trash2, Mic, Camera, Upload, Copy,
  Pencil, Eraser, Undo2, Sparkles, Loader2, HardDrive, Video,
} from 'lucide-react'
import { shrinkToDataUrl } from '@/lib/image'
import { uploadMedia, signPhotos } from '@/lib/photoStore'
import { isPdf, isVideo, kindOfFile, mediaProblem, type MediaKind } from '@/lib/siteMedia'
import { useDictation, appendPhrase } from '@/lib/useDictation'
import { sortPhotoNotes } from '@/lib/ai'
import { useBusinessSettings } from '@/pages/SettingsPage'

type Row = Record<string, any>

export type SVArea = { id: string; name: string; condition: string; prep: string; l: number; w: number; h: number; notes: string }
/**
 * `path` is the bucket path for anything taken since photos moved to storage.
 * `data` is the inline data URL older visits still carry, and the local
 * preview shown while an upload is in flight — the renderer takes either.
 */
export type SVPhoto = {
  id: string; data?: string; path?: string; tag: string
  /** Photo or video. Absent on every visit recorded before video existed. */
  kind?: MediaKind
  mime?: string
  /** The short typed label. */
  label: string
  /** The dictated note, kept verbatim. Never overwritten by the sort. */
  voice?: string
  /** The note sorted under the three headings. All optional: older visits
   *  have none, and a note that says nothing about a heading leaves it empty. */
  prep?: string
  access?: string
  painting?: string
}
export type SVVoice = { id: string; text: string }

export type SVState = {
  date: string; jobId: string; client: string; address: string; jobType: string
  notes: string; status: string
  areas: SVArea[]; photos: SVPhoto[]; voiceNotes: SVVoice[]
  substrates: Record<string, SubEntry>
  sketch: string | null
}

const JOB_TYPES = ['Interior repaint', 'Exterior repaint', 'Full repaint', 'New build - exterior', 'New build - interior', 'Hourly rate', 'Limewash / specialty', 'Other']

const CARD = 'bg-white border border-black/[0.12] rounded-xl p-4 mb-3.5'
const CT = 'text-[13px] font-bold'
const INP = 'w-full px-2 py-1.5 text-[13px] bg-white border border-black/20 rounded-lg focus:outline-none focus:ring-1 focus:ring-blue-500'
const BTN = 'flex items-center gap-1.5 px-2.5 py-1.5 text-[12px] bg-white border border-black/20 rounded-lg hover:bg-[#f5f4f0]'
const BTN_P = 'flex items-center gap-1.5 px-2.5 py-1.5 text-[12px] bg-blue-600 hover:bg-blue-700 text-white rounded-lg'
const BTN_STOP = 'flex items-center gap-1.5 px-2.5 py-1.5 text-[12px] bg-[#dc2626] hover:bg-[#b91c1c] text-white rounded-lg'

export const emptyArea = (n: number): SVArea =>
  ({ id: genId('ar'), name: `Area ${n}`, condition: 'Good', prep: '', l: 0, w: 0, h: 0, notes: '' })
export function emptySVState(): SVState {
  const substrates = emptySubstrates()
  return {
    date: today(), jobId: '', client: '', address: '', jobType: JOB_TYPES[0],
    notes: '', status: 'Draft',
    areas: [emptyArea(1)], photos: [], voiceNotes: [], substrates, sketch: null,
  }
}

// Fill in any substrate the saved record predates
export function normaliseSV(s: Partial<SVState> | null | undefined): SVState {
  const base = emptySVState()
  if (!s) return base
  const substrates = normaliseSubstrates(s.substrates)
  return {
    ...base, ...s, substrates,
    areas: s.areas?.length ? s.areas.map((a: any, i: number) => ({ ...emptyArea(i + 1), ...a })) : base.areas,
    photos: s.photos ?? [], voiceNotes: s.voiceNotes ?? [],
  }
}

// ── Sketch pad with pen/erase, colour, size, undo ────────────
function Sketch({ value, onChange }: { value: string | null; onChange: (v: string | null) => void }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const drawing = useRef(false)
  const history = useRef<string[]>([])
  const [tool, setTool] = useState<'pen' | 'erase'>('pen')
  const [colour, setColour] = useState('#1a1a1a')
  const [size, setSize] = useState(4)

  useEffect(() => {
    const c = ref.current
    if (!c) return
    const ctx = c.getContext('2d')!
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, c.width, c.height)
    if (value) {
      const img = new Image()
      img.onload = () => ctx.drawImage(img, 0, 0)
      img.src = value
    }
  }, [value])

  const pos = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = ref.current!
    const r = c.getBoundingClientRect()
    return { x: (e.clientX - r.left) * (c.width / r.width), y: (e.clientY - r.top) * (c.height / r.height) }
  }

  function down(e: React.PointerEvent<HTMLCanvasElement>) {
    const c = ref.current!
    history.current.push(c.toDataURL('image/png'))
    if (history.current.length > 20) history.current.shift()
    drawing.current = true
    const ctx = c.getContext('2d')!
    const { x, y } = pos(e)
    ctx.beginPath(); ctx.moveTo(x, y)
    ctx.lineCap = 'round'; ctx.lineJoin = 'round'
    ctx.lineWidth = tool === 'erase' ? size * 3 : size
    ctx.strokeStyle = tool === 'erase' ? '#fff' : colour
    c.setPointerCapture(e.pointerId)
  }
  function move(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!drawing.current) return
    const ctx = ref.current!.getContext('2d')!
    const { x, y } = pos(e)
    ctx.lineTo(x, y); ctx.stroke()
  }
  function up() {
    if (!drawing.current) return
    drawing.current = false
    onChange(ref.current!.toDataURL('image/png'))
  }
  function undo() {
    const prev = history.current.pop()
    if (!prev) return
    const ctx = ref.current!.getContext('2d')!
    const img = new Image()
    img.onload = () => {
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, ref.current!.width, ref.current!.height)
      ctx.drawImage(img, 0, 0)
      onChange(ref.current!.toDataURL('image/png'))
    }
    img.src = prev
  }
  function clear() {
    const c = ref.current!
    history.current.push(c.toDataURL('image/png'))
    const ctx = c.getContext('2d')!
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height)
    onChange(null)
  }

  return (
    <div className="border border-black/[0.12] rounded-[10px] overflow-hidden">
      <div className="flex justify-between items-center px-3 py-2 border-b border-black/[0.12] bg-[#f9f9f7] flex-wrap gap-1.5">
        <div className="flex gap-1.5 items-center">
          <button onClick={() => setTool('pen')}
            className={`flex items-center gap-1 px-2.5 py-1 text-[12px] rounded-lg border ${tool === 'pen' ? 'bg-blue-600 text-white border-blue-600' : 'bg-white border-black/20'}`}>
            <Pencil size={12} /> Pen
          </button>
          <button onClick={() => setTool('erase')}
            className={`flex items-center gap-1 px-2.5 py-1 text-[12px] rounded-lg border ${tool === 'erase' ? 'bg-blue-600 text-white border-blue-600' : 'bg-white border-black/20'}`}>
            <Eraser size={12} /> Erase
          </button>
          <input type="color" value={colour} onChange={e => setColour(e.target.value)}
            className="w-7 h-7 border border-black/[0.12] rounded p-0.5 cursor-pointer" />
          <select value={size} onChange={e => setSize(parseInt(e.target.value))}
            className="px-1.5 py-1 border border-black/[0.12] rounded-md text-xs bg-white">
            <option value={2}>Thin</option>
            <option value={4}>Medium</option>
            <option value={8}>Thick</option>
            <option value={16}>Bold</option>
          </select>
        </div>
        <div className="flex gap-1.5">
          <button onClick={undo} className={BTN}><Undo2 size={12} /> Undo</button>
          <button onClick={clear} className={`${BTN} text-[#c0392b]`}><Trash2 size={12} /> Clear</button>
        </div>
      </div>
      <canvas ref={ref} width={600} height={375}
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerLeave={up}
        className="w-full h-auto block bg-white cursor-crosshair touch-none" />
    </div>
  )
}

export default function SiteVisitEditor({ initial, jobs, visitId, userId, isNew, onClose, onSave, onAIParse, aiBusy }: {
  initial: SVState
  jobs: Row[]
  /** Minted before the editor opens — a photo uploads under it immediately. */
  visitId: string
  userId: string
  isNew: boolean
  onClose: () => void
  onSave: (state: SVState, complete: boolean) => void
  /** Reads the photos into a scope and returns what to merge in. */
  onAIParse?: (state: SVState) => Promise<Partial<SVState> | null>
  aiBusy?: boolean
}) {
  const [sv, setSv] = useState<SVState>(initial)
  const { data: biz } = useBusinessSettings()
  const apiKey = biz?.ai_api_key?.trim() ?? ''
  const [sorting, setSorting] = useState('')
  const [sortErr, setSortErr] = useState('')
  const dict = useDictation()
  // Which field the microphone is feeding: the visit's voice notes, or one
  // photo's caption. Only one can be dictating at a time.
  const [dictTarget, setDictTarget] = useState<string>('')
  // Photo id -> something an <img> can show: a signed bucket link, or the
  // inline data URL an older visit carries.
  const [photoSrc, setPhotoSrc] = useState<Record<string, string>>({})
  const [uploading, setUploading] = useState(0)
  const camRef = useRef<HTMLInputElement>(null)
  const vidRef = useRef<HTMLInputElement>(null)
  const upRef = useRef<HTMLInputElement>(null)
  const driveRef = useRef<HTMLInputElement>(null)
  const [photoNote, setPhotoNote] = useState('')

  const patch = (p: Partial<SVState>) => setSv(s => ({ ...s, ...p }))

  // Areas
  const setArea = (id: string, p: Partial<SVArea>) =>
    setSv(s => ({ ...s, areas: s.areas.map(a => a.id === id ? { ...a, ...p } : a) }))
  const addArea = () => setSv(s => ({ ...s, areas: [...s.areas, emptyArea(s.areas.length + 1)] }))
  const dupArea = (a: SVArea) =>
    setSv(s => ({ ...s, areas: [...s.areas, { ...a, id: genId('ar'), name: `${a.name} (copy)` }] }))
  const delArea = (id: string) => setSv(s => ({ ...s, areas: s.areas.filter(a => a.id !== id) }))

  // Photos
  async function addPhotos(e: React.ChangeEvent<HTMLInputElement>, tag = 'reference') {
    const picked = Array.from(e.target.files ?? [])
    e.target.value = ''
    if (!picked.length) return
    // The Drive button's input is unfiltered on purpose — on Android an
    // accept of image/* opens the photo picker, which cannot see Drive — so
    // anything that is not an image is turned away here rather than being
    // shrunk, uploaded and then found to be a spreadsheet.
    const files = picked.filter(f =>
      f.type.startsWith('image/') || f.type.startsWith('video/') || f.type === 'application/pdf')
    const refused = files.map(mediaProblem).filter(Boolean)
    setPhotoNote([
      files.length < picked.length
        ? `${picked.length - files.length} file${picked.length - files.length !== 1 ? 's' : ''} skipped — photos, video and PDFs only.`
        : '',
      ...refused,
    ].filter(Boolean).join(' '))
    if (!files.length) return
    setUploading(n => n + files.length)

    for (const file of files) {
      const id = genId('ph')
      try {
        // Show it immediately from a local preview, then upload. Standing on a
        // site with one bar of signal, waiting on a round trip before the photo
        // appears makes the app feel broken.
        // A video cannot be shrunk in a browser, so it previews from a local
        // blob URL and goes up as it came.
        const kind = kindOfFile(file)
        if (mediaProblem(file)) continue
        const preview = kind === 'photo' ? await shrinkToDataUrl(file) : URL.createObjectURL(file)
        setSv(s => ({ ...s, photos: [...s.photos, { id, data: preview, tag, label: '', kind }] }))
        setPhotoSrc(prev => ({ ...prev, [id]: preview }))

        const up = await uploadMedia(file, userId, visitId, id)
        // Drop the inline copy once it is in the bucket: keeping both is what
        // made these rows too big to save. The preview stays in photoSrc so
        // the image does not blink.
        setSv(s => ({ ...s, photos: s.photos.map(x =>
          x.id === id ? { ...x, path: up.path, kind: up.kind, mime: up.mime, data: undefined } : x) }))
      } catch (err: any) {
        // Keep the inline copy so the photo is not lost — an oversized row is
        // better than a photo the estimator thinks they took and did not.
        alert(err?.message ?? `Could not add ${file.name}.`)
      } finally {
        setUploading(n => Math.max(0, n - 1))
      }
    }
  }

  // Bucket paths are not URLs, so they have to be signed before they render.
  useEffect(() => {
    let live = true
    signPhotos(sv.photos).then(map => { if (live) setPhotoSrc(prev => ({ ...prev, ...map })) })
    return () => { live = false }
  }, [sv.photos])

  const srcOf = (p: SVPhoto) => photoSrc[p.id] ?? p.data ?? ''

  // Voice
  /** Dictate into the visit's voice notes, as one growing note per session. */
  function record() {
    if (!dict.supported) {
      alert('Voice input is not supported in this browser. Chrome or Edge on Android, or Safari on iOS.')
      return
    }
    if (dict.listening) { dict.stop(); setDictTarget(''); return }
    const id = genId('vn')
    let first = true
    setDictTarget('notes')
    dict.start(phrase => {
      setSv(s => {
        if (first) {
          first = false
          return { ...s, voiceNotes: [...s.voiceNotes, { id, text: phrase }] }
        }
        return {
          ...s,
          voiceNotes: s.voiceNotes.map(v => v.id === id ? { ...v, text: appendPhrase(v.text, phrase) } : v),
        }
      })
    })
  }

  /**
   * Dictate this photo's note. It goes to its own field rather than the
   * caption: the caption is the two words the grid shows, and a paragraph
   * spoken over the top of it would bury them.
   */
  function recordVoice(photoId: string) {
    if (!dict.supported) {
      alert('Voice input is not supported in this browser. Chrome or Edge on Android, or Safari on iOS.')
      return
    }
    if (dict.listening) { dict.stop(); setDictTarget(''); return }
    setDictTarget(photoId)
    dict.start(phrase => {
      setSv(s => ({
        ...s,
        photos: s.photos.map(x => x.id === photoId ? { ...x, voice: appendPhrase(x.voice ?? '', phrase) } : x),
      }))
    })
  }

  const setPhoto = (id: string, patch: Partial<SVPhoto>) =>
    setSv(s => ({ ...s, photos: s.photos.map(x => x.id === id ? { ...x, ...patch } : x) }))

  /**
   * Sort the spoken notes under prep / access / painting. The transcript is
   * left exactly as dictated, so a poor split costs nothing and the button can
   * be pressed again. `only` sorts one photo; without it, every photo that has
   * a note is sent in one request.
   */
  async function sortNotes(only?: string) {
    if (!apiKey) { setSortErr('Add your Anthropic API key in Settings to sort the notes.'); return }
    const pool = (only ? sv.photos.filter(p => p.id === only) : sv.photos)
      .filter(p => (p.voice ?? '').trim())
    if (!pool.length) { setSortErr('No spoken notes to sort yet.'); return }
    setSortErr(''); setSorting(only || 'all')
    try {
      const out = await sortPhotoNotes(apiKey, pool.map(p => ({
        id: p.id, caption: p.label, note: p.voice ?? '',
      })))
      if (!out.length) { setSortErr('Nothing came back. Try again.'); return }
      const by = new Map(out.map(r => [r.id, r]))
      setSv(s => ({
        ...s,
        photos: s.photos.map(x => {
          const r = by.get(x.id)
          return r ? { ...x, prep: r.prep, access: r.access, painting: r.painting } : x
        }),
      }))
    } catch (e: any) {
      setSortErr(e?.message || 'Could not sort the notes.')
    } finally { setSorting('') }
  }

  return (
    <div className="fixed inset-0 z-[200] bg-[#f5f4f0] overflow-y-auto overscroll-contain">
      {/* Sticky header */}
      <div className="bg-white border-b-2 border-black/[0.12] px-4 py-3 flex justify-between items-center sticky top-0 z-10 flex-wrap gap-2">
        <div className="flex items-center gap-3">
          <button onClick={onClose} className={BTN}><ArrowLeft size={13} /> Back</button>
          <h2 className="text-base font-semibold m-0">{isNew ? 'New Site Visit' : (sv.client || 'Site Visit')}</h2>
        </div>
        <div className="flex gap-2 flex-wrap">
          <button onClick={() => onSave(sv, false)} className={BTN}><Save size={13} /> Save Draft</button>
          <button onClick={() => onSave(sv, true)} className={BTN_P}><Check size={13} /> Complete &amp; Link to Job</button>
        </div>
      </div>

      <div className="max-w-[900px] mx-auto p-4">
        {/* Visit details */}
        <div className={CARD}>
          <div className={`${CT} mb-2.5`}>Visit details</div>
          <div className="grid gap-2.5" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(200px,1fr))' }}>
            <div>
              <label className="block text-xs font-medium text-gray-500 mb-1">Date</label>
              <input type="date" value={sv.date} onChange={e => patch({ date: e.target.value })} className={INP} />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-500 mb-1">Link to job</label>
              <JobPicker jobs={jobs} value={sv.jobId} label={null}
                noneLabel="— Standalone visit —"
                onChange={(id, j) => patch({ jobId: id, ...(j ? { client: j.client ?? '', address: j.address ?? '', jobType: (j as any).type ?? sv.jobType } : {}) })} />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-500 mb-1">Client name</label>
              <input value={sv.client} onChange={e => patch({ client: e.target.value })} className={INP} />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-500 mb-1">Address</label>
              <input value={sv.address} onChange={e => patch({ address: e.target.value })} className={INP} />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-500 mb-1">Job type</label>
              <select value={sv.jobType} onChange={e => patch({ jobType: e.target.value })} className={INP}>
                {JOB_TYPES.map(t => <option key={t}>{t}</option>)}
              </select>
            </div>
            <div style={{ gridColumn: '1 / -1' }}>
              <label className="block text-xs font-medium text-gray-500 mb-1">General notes</label>
              <textarea rows={3} value={sv.notes} onChange={e => patch({ notes: e.target.value })} className={`${INP} resize-y`} />
            </div>
          </div>
        </div>

        {/* Voice notes */}
        <div className={CARD}>
          <div className="flex justify-between items-center mb-2.5 gap-2 flex-wrap">
            <div className={CT}>Voice notes</div>
            <button onClick={record} className={dict.listening && dictTarget === 'notes' ? BTN_STOP : BTN_P}>
              <Mic size={13} /> {dict.listening && dictTarget === 'notes' ? 'Stop' : 'Record voice note'}
            </button>
          </div>
          <div className="flex flex-col gap-1.5">
            {sv.voiceNotes.map(vn => (
              <div key={vn.id} className="bg-[#f0fdf4] rounded-lg px-3 py-2 flex justify-between items-start gap-2">
                {/* Editable: a misheard word used to mean deleting the note and
                    saying the whole thing again. */}
                <textarea value={vn.text} rows={Math.min(6, Math.max(1, Math.ceil(vn.text.length / 60)))}
                  onChange={e => setSv(s => ({
                    ...s, voiceNotes: s.voiceNotes.map(v => v.id === vn.id ? { ...v, text: e.target.value } : v),
                  }))}
                  className="text-[13px] flex-1 bg-transparent border-0 outline-none resize-y leading-snug" />
                <button onClick={() => setSv(s => ({ ...s, voiceNotes: s.voiceNotes.filter(v => v.id !== vn.id) }))}
                  className="text-[#666] text-base leading-none shrink-0">×</button>
              </div>
            ))}
          </div>
          {dict.listening && dictTarget === 'notes' && (
            <div className="text-xs text-[#dc2626] mt-2">
              ● Listening — keep talking, it carries on through pauses. Press Stop when you are done.
              {dict.interim && <span className="block text-[#666] italic mt-0.5">{dict.interim}</span>}
            </div>
          )}
          {dict.error && <div className="text-xs text-[#c0392b] mt-2">{dict.error}</div>}
          {!dict.supported && (
            <div className="text-xs text-[#92400e] mt-2">
              This browser cannot do voice input. Chrome or Edge on Android, Safari on iOS.
            </div>
          )}
          {onAIParse && (
            <div className="mt-2.5 px-3 py-2 bg-[#fefce8] rounded-lg text-xs text-[#92400e] flex items-center justify-between gap-2 flex-wrap">
              <span className="flex items-center gap-1.5">
                <Sparkles size={13} /> Take photos and describe them, then let AI work out the surfaces,
                their condition and the prep they need. It counts doors and windows but will not
                guess an area from a photo — those it leaves for you to measure.
              </span>
              <button onClick={async () => {
                  const patch = await onAIParse(sv)
                  if (patch) setSv(s => ({ ...s, ...patch }))
                }} disabled={aiBusy}
                className="flex items-center gap-1.5 px-2.5 py-1.5 text-[12px] rounded-lg bg-[#eab308] text-white border border-[#d97706] whitespace-nowrap disabled:opacity-50">
                {aiBusy ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />} AI Parse
              </button>
            </div>
          )}
        </div>

        {/* Areas */}
        <div className={CARD}>
          <div className={`${CT} mb-3`}>Areas / Rooms</div>
          {sv.areas.map(a => {
            const hasD = a.l && a.w && a.h
            const wallSqm = hasD ? Math.round(2 * (a.l + a.w) * a.h * 10) / 10 : 0
            const ceilSqm = hasD ? Math.round(a.l * a.w * 10) / 10 : 0
            return (
              <div key={a.id} className="border border-black/[0.12] rounded-[10px] p-3 mb-2.5">
                <div className="flex justify-between items-center mb-2.5 gap-2">
                  <input value={a.name} onChange={e => setArea(a.id, { name: e.target.value })}
                    className="font-semibold text-sm border-0 border-b border-black/[0.12] py-1 bg-transparent w-[180px] outline-none" />
                  <div className="flex gap-1.5 items-center">
                    <button onClick={() => dupArea(a)} title="Duplicate this area"
                      className="flex items-center gap-1 px-2 py-1 text-[11px] border border-black/[0.12] rounded-[7px] text-[#666] bg-white">
                      <Copy size={11} /> Duplicate
                    </button>
                    <button onClick={() => delArea(a.id)} className="text-[#666] text-lg leading-none px-1">×</button>
                  </div>
                </div>
                <div className="grid gap-2 mb-2" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(160px,1fr))' }}>
                  <div>
                    <label className="block text-xs font-medium text-gray-500 mb-1">Condition</label>
                    <select value={a.condition} onChange={e => setArea(a.id, { condition: e.target.value })} className={INP}>
                      {SV_CONDITIONS.map(c => <option key={c}>{c}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-gray-500 mb-1">Prep needed</label>
                    <input value={a.prep} onChange={e => setArea(a.id, { prep: e.target.value })}
                      placeholder="e.g. Fill cracks, sand, prime" className={INP} />
                  </div>
                </div>
                <div className="bg-[#f8f8f6] rounded-lg p-2.5 mb-2">
                  <div className="text-[11px] font-semibold text-[#666] uppercase tracking-wide mb-2">Dimensions</div>
                  <div className="grid grid-cols-3 gap-1.5 mb-1.5">
                    {(['l', 'w', 'h'] as const).map(k => (
                      <div key={k}>
                        <label className="block text-xs font-medium text-gray-500 mb-1">
                          {k === 'l' ? 'Length' : k === 'w' ? 'Width' : 'Height'} (m)
                        </label>
                        <input type="number" min={0} step="0.1" value={a[k] || ''} placeholder="0.0"
                          onChange={e => setArea(a.id, { [k]: parseFloat(e.target.value) || 0 } as Partial<SVArea>)}
                          className={INP} />
                      </div>
                    ))}
                  </div>
                  {wallSqm > 0 && (
                    <div className="text-xs text-[#0a7c4e] font-semibold">Walls: {wallSqm} m² · Ceiling: {ceilSqm} m²</div>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-500 mb-1">Notes</label>
                  <textarea rows={2} value={a.notes} onChange={e => setArea(a.id, { notes: e.target.value })} className={`${INP} resize-y`} />
                </div>
              </div>
            )
          })}
          <button onClick={addArea} className={`${BTN_P} w-full justify-center mt-2`}><Plus size={13} /> Add area</button>
        </div>

        {/* Photos */}
        <div className={CARD}>
          <div className="flex justify-between items-center mb-3 gap-2 flex-wrap">
            <div className={CT}>Photos</div>
            <div className="flex gap-2">
              <button onClick={() => camRef.current?.click()} className={BTN_P}><Camera size={13} /> Take photo</button>
              <input ref={camRef} type="file" accept="image/*" capture="environment" className="hidden"
                onChange={e => addPhotos(e, 'before')} />
              {/* Its own input, because an accept of both on one camera button
                  opens a picker that cannot record. */}
              <button onClick={() => vidRef.current?.click()} className={BTN}><Video size={13} /> Record video</button>
              <input ref={vidRef} type="file" accept="video/*" capture="environment" className="hidden"
                onChange={e => addPhotos(e, 'reference')} />
              <button onClick={() => upRef.current?.click()} className={BTN}><Upload size={13} /> Gallery</button>
              <input ref={upRef} type="file" accept="image/*,video/*,application/pdf" multiple className="hidden"
                onChange={e => addPhotos(e, 'reference')} />
              {/* Unfiltered, so Android opens the document picker that lists
                  Google Drive as a provider instead of the gallery-only photo
                  picker. addPhotos turns away anything that is not an image. */}
              <button onClick={() => driveRef.current?.click()} className={BTN}
                title="Opens the system file picker, where Google Drive and other cloud providers appear">
                <HardDrive size={13} /> Drive / Files
              </button>
              <input ref={driveRef} type="file" multiple className="hidden"
                onChange={e => addPhotos(e, 'reference')} />
              {/* Where Drive is set up, the Picker proper: searchable, and the
                  same on a laptop as on the phone. */}
              <DrivePickerButton className={BTN}
                config={{ clientId: biz?.google_client_id, apiKey: biz?.google_api_key }}
                onFiles={files => addPhotos({ target: { files, value: '' } } as any, 'reference')} />
              {/* One request for the lot: ten photos dictated on a walkthrough
                  should not be ten taps and ten calls. */}
              {sv.photos.some(p => (p.voice ?? '').trim()) && (
                <button onClick={() => sortNotes()} disabled={!!sorting} className={BTN}>
                  <Sparkles size={13} /> {sorting === 'all' ? 'Sorting…' : 'Sort all notes'}
                </button>
              )}
            </div>
          </div>
          {photoNote && <div className="text-[11px] text-[#b3261e] mb-2">{photoNote}</div>}
          {sortErr && (
            <div className="mb-2 text-[11px] text-[#991b1b] bg-[#fee2e2] border border-[#fca5a5] rounded px-2 py-1.5">
              {sortErr}
            </div>
          )}
          {sv.photos.length === 0 ? (
            <div className="text-center py-6 text-[#666] text-[13px]">
              <Camera size={32} className="mx-auto mb-2 opacity-30" />
              No photos or video yet — tap "Take photo" or "Record video"
            </div>
          ) : (
            <div className="grid gap-2.5" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(230px,1fr))' }}>
              {sv.photos.map(p => (
                <div key={p.id} className="border border-black/[0.12] rounded-[10px] overflow-hidden relative">
                  {isPdf(p)
                    ? <iframe src={srcOf(p)} title={p.label || 'Plan'} className="w-full h-[130px] bg-white block" />
                    : isVideo(p)
                      ? <video src={srcOf(p)} controls playsInline preload="metadata"
                          className="w-full h-[130px] bg-black block" />
                      : <img src={srcOf(p)} alt={p.label} className="w-full h-[130px] object-cover block" />}
                  <div className="px-2 py-1.5">
                    <select value={p.tag}
                      onChange={e => setSv(s => ({ ...s, photos: s.photos.map(x => x.id === p.id ? { ...x, tag: e.target.value } : x) }))}
                      className="w-full px-1 py-0.5 border border-black/[0.12] rounded-[5px] text-[11px] mb-1 bg-white">
                      {SV_PHOTO_TAGS.map(t => <option key={t} value={t}>{t[0].toUpperCase() + t.slice(1)}</option>)}
                    </select>
                    <div className="text-[10px] font-bold text-center py-0.5 rounded"
                      style={{ background: SV_TAG_BG[p.tag] ?? SV_TAG_BG.reference, color: SV_TAG_FG[p.tag] ?? SV_TAG_FG.reference }}>
                      {(p.tag || 'reference').toUpperCase()}
                    </div>
                    <div className="border-t border-black/[0.12] mt-1 pt-1">
                      <input value={p.label} placeholder="Caption — e.g. south wall"
                        onChange={e => setPhoto(p.id, { label: e.target.value })}
                        className="w-full text-[11px] border-0 py-0.5 bg-transparent outline-none font-medium" />
                    </div>

                    {/* The spoken note, kept exactly as dictated. */}
                    <div className="mt-1">
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[9px] font-bold uppercase tracking-wide text-[#666]">Spoken note</span>
                        {dict.supported && (
                          <button onClick={() => recordVoice(p.id)}
                            title={dict.listening && dictTarget === p.id ? 'Stop' : 'Record a note for this photo'}
                            className={`flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                              dict.listening && dictTarget === p.id
                                ? 'bg-[#fee2e2] text-[#dc2626]'
                                : 'bg-[#dbeafe] text-[#2563eb]'}`}>
                            <Mic size={11} />
                            {dict.listening && dictTarget === p.id ? 'Stop' : 'Record'}
                          </button>
                        )}
                      </div>
                      <textarea value={p.voice ?? ''} rows={2}
                        placeholder="Prep, access and painting — say it all in one go"
                        onChange={e => setPhoto(p.id, { voice: e.target.value })}
                        className="w-full text-[11px] mt-0.5 px-1.5 py-1 border border-black/[0.12] rounded bg-white outline-none resize-y" />
                      {dict.listening && dictTarget === p.id && (
                        <div className="text-[10px] text-[#dc2626]">
                          ● Listening{dict.interim ? ` — ${dict.interim}` : '…'}
                        </div>
                      )}
                      {(p.voice ?? '').trim() && (
                        <button onClick={() => sortNotes(p.id)} disabled={!!sorting}
                          className="mt-1 w-full text-[10px] font-semibold py-1 rounded bg-[#f5f4f0] border border-black/[0.12] hover:bg-white disabled:opacity-50">
                          {sorting === p.id ? 'Sorting…' : 'Sort into prep / access / painting'}
                        </button>
                      )}
                    </div>

                    {/* The three headings. Shown once there is something in
                        them, or once a note exists to sort — an empty heading
                        is a real answer, so it stays visible and editable. */}
                    {((p.voice ?? '').trim() || p.prep || p.access || p.painting) && (
                      <div className="mt-1.5 flex flex-col gap-1">
                        {([
                          ['Prep', 'prep', '#92400e', '#fef3c7'],
                          ['Access', 'access', '#1e40af', '#dbeafe'],
                          ['Painting', 'painting', '#166534', '#dcfce7'],
                        ] as const).map(([label, key, fg, bg]) => (
                          <div key={key}>
                            <span className="text-[9px] font-bold uppercase tracking-wide px-1 rounded"
                              style={{ color: fg, background: bg }}>{label}</span>
                            <textarea value={(p as any)[key] ?? ''} rows={2} placeholder="—"
                              onChange={e => setPhoto(p.id, { [key]: e.target.value } as Partial<SVPhoto>)}
                              className="w-full text-[11px] mt-0.5 px-1.5 py-1 border border-black/[0.12] rounded bg-white outline-none resize-y" />
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                  <button onClick={() => setSv(s => ({ ...s, photos: s.photos.filter(x => x.id !== p.id) }))}
                    className="absolute top-1 right-1 w-[22px] h-[22px] rounded-full bg-black/60 text-white text-sm leading-none flex items-center justify-center">×</button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Substrates & elements */}
        <div className={CARD}>
          <div className="flex justify-between items-center mb-3 gap-2 flex-wrap">
            <div className={CT}>Substrates &amp; Elements</div>
            <span className="text-[11px] text-[#666]">Tick what's included · pick a type or enter your own · enter qty/area</span>
          </div>
          <SubstratePicker value={sv.substrates} onChange={substrates => patch({ substrates })} />
        </div>

        {/* Sketch */}
        <div className={CARD}>
          <div className="flex justify-between items-center mb-3 gap-2 flex-wrap">
            <div className={CT}>Sketch / Floor Plan</div>
            <span className="text-[11px] text-[#666]">Draw a rough plan or mark up areas</span>
          </div>
          <Sketch value={sv.sketch} onChange={v => patch({ sketch: v })} />
        </div>
      </div>
    </div>
  )
}
