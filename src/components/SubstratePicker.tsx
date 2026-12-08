import { useState } from 'react'
import {
  SUBSTRATES, GROUPS, GROUP_HDR, GROUP_BG, unitLabel, subTotal, newSubLine,
  UC_OPTS, COLOUR_OPTS, defaultCoat, lineCoat, conditionCoat, hasMixedCoats,
  type CoatSettings, type Condition, type SubLine,
  type SubEntry, type SubGroup,
} from '@/lib/substrates'
import { APP_OPTS, FINISH_OPTS } from '@/lib/quoteData'
import { Trash2, SlidersHorizontal, Copy, Plus } from 'lucide-react'
import NewSubstrate from '@/components/NewSubstrate'
import {
  useSubstrateCatalogue, draftFrom, blankDraft, type SubstrateDraft,
} from '@/lib/useSubstrateCatalogue'

/**
 * The substrate checklist, shared by the site visit and the quote builder so
 * a visit's takeoff lands in the quote unchanged. Tick a substrate, then add
 * one line per type — the type field is a combo box: pick a preset or type
 * your own.
 */
export default function SubstratePicker({
  value, onChange, groups = GROUPS, showCoating = false, highlight = '', mixed = false,
  parts, onAssignPart, editable = false,
}: {
  value: Record<string, SubEntry>
  onChange: (next: Record<string, SubEntry>) => void
  groups?: SubGroup[]
  /** V16's per-substrate coating settings panel. On in the quote builder. */
  showCoating?: boolean
  /** Ring this substrate's row — the scope panel flashes the row it points at. */
  highlight?: string
  /**
   * A renovation: the same substrate holds existing surfaces and new ones.
   * Turns on the per-line Existing / New choice and the per-line coating
   * override, which is the only place that distinction can be made — no
   * setting on the job can say "these six doors but not those three".
   */
  mixed?: boolean
  /**
   * The priced parts a quote is split into, when it is.
   *
   * Shown against each substrate as it is measured, rather than sorted out
   * at the end: a client who asked for interior and exterior priced
   * separately asked before the quantities were taken, and deciding where a
   * surface belongs is easiest at the moment you are typing its number.
   */
  parts?: { id: string; label: string; keys: string[] }[]
  onAssignPart?: (key: string, partId: string) => void
  /**
   * Add a substrate to the catalogue from here, by copying a row or from
   * blank. On in the quote builder, because that is where you find out one is
   * missing — but it writes to the same settings record Settings does, so what
   * you add is a substrate everywhere, not a one-off line on this quote.
   */
  editable?: boolean
}) {
  const [openCoat, setOpenCoat] = useState<Set<string>>(new Set())
  const [openLine, setOpenLine] = useState<Set<string>>(new Set())
  const toggleLine = (id: string) => setOpenLine(o => {
    const n = new Set(o); n.has(id) ? n.delete(id) : n.add(id); return n
  })
  const toggleCoat = (key: string) => setOpenCoat(o => {
    const n = new Set(o); n.has(key) ? n.delete(key) : n.add(key); return n
  })

  // The catalogue write path. Mounted whether or not `editable` is set — a
  // hook cannot be conditional — but it only reads a cached query until used.
  const cat = useSubstrateCatalogue()
  const [draft, setDraft] = useState<{ d: SubstrateDraft; at: SubGroup; from?: string } | null>(null)

  const setEntry = (key: string, patch: Partial<SubEntry>) =>
    onChange({ ...value, [key]: { ...value[key], ...patch } })

  const setCoat = (key: string, patch: Partial<CoatSettings>) =>
    setEntry(key, { coat: { ...(value[key]?.coat ?? defaultCoat(SUBSTRATES.find(x => x.key === key))), ...patch } })

  const setLine = (key: string, lineId: string, patch: Partial<SubEntry['lines'][0]>) =>
    setEntry(key, { lines: value[key].lines.map(l => l.id === lineId ? { ...l, ...patch } : l) })

  const addLine = (key: string, cond: Condition = '') =>
    setEntry(key, { lines: [...value[key].lines, { ...newSubLine(), cond }] })

  /** Set or clear one field of a line's own coating override. */
  const setLineCoat = (key: string, line: SubLine, patch: Partial<CoatSettings>) => {
    const next = { ...(line.coat ?? {}), ...patch }
    // A field set back to what the line would get anyway stops being an
    // override, so the line goes on following the substrate afterwards.
    const inherited = conditionCoat(
      value[key]?.coat ?? defaultCoat(SUBSTRATES.find(x => x.key === key)), line.cond)
    for (const k of Object.keys(next) as (keyof CoatSettings)[]) {
      if (next[k] === inherited[k]) delete next[k]
    }
    setLine(key, line.id, { coat: Object.keys(next).length ? next : undefined })
  }

  const delLine = (key: string, lineId: string) =>
    setEntry(key, { lines: value[key].lines.filter(l => l.id !== lineId) })

  /** Saved, then ticked with an empty line — you added it in order to measure it. */
  async function saveDraft() {
    if (!draft) return
    try {
      const key = await cat.add(draft.d)
      onChange({ ...value, [key]: { inc: true, lines: [newSubLine()] } })
      setDraft(null)
    } catch { /* the message is shown on the form */ }
  }

  const openCopy = (key: string) => {
    const d = draftFrom(key)
    if (d) setDraft({ d, at: d.group, from: d.label })
  }

  return (
    <div>
      {groups.map(group => (
        <div key={group}>
          <div className="px-3 py-1.5 text-[10px] font-extrabold uppercase tracking-widest text-[#444] mt-2 first:mt-0"
            style={{ background: GROUP_HDR[group], borderRadius: '6px 6px 0 0' }}>
            {group}
          </div>
          {SUBSTRATES.filter(s => s.group === group).map(s => {
            const entry = value[s.key] ?? { inc: false, lines: [] }
            const total = subTotal(entry)
            return (
              <div key={s.key} id={`subrow-${s.key}`}
                className={`border border-black/[0.08] border-t-0 px-3 py-2.5 transition-all ${
                  highlight === s.key ? 'ring-2 ring-blue-500 ring-inset' : ''}`}
                style={{ background: entry.inc ? '#fff' : GROUP_BG[group], opacity: entry.inc ? 1 : 0.55 }}>
                <div className="flex items-center gap-2 flex-wrap">
                  <input type="checkbox" id={`sub-${s.key}`} checked={entry.inc}
                    onChange={e => setEntry(s.key, {
                      inc: e.target.checked,
                      lines: entry.lines.length ? entry.lines : [newSubLine()],
                    })}
                    className="w-5 h-5 cursor-pointer shrink-0 accent-blue-600" />
                  <label htmlFor={`sub-${s.key}`} className="text-[13px] font-semibold cursor-pointer flex-1 min-w-[110px]">
                    {s.label}
                    <span className="block text-[10px] font-normal text-[#666]">{s.paint}</span>
                  </label>
                  {total > 0 && (
                    <span className="text-[11px] font-bold text-[#0a7c4e] bg-[#dcfce7] rounded-[5px] px-1.5 py-0.5 whitespace-nowrap">
                      {total} {unitLabel(s.unit)}
                    </span>
                  )}
                  {entry.inc && showCoating && (
                    <button onClick={() => toggleCoat(s.key)} title="Coating settings"
                      className={`px-2 py-1 rounded-[7px] border text-[11px] ${openCoat.has(s.key) ? 'border-[#2563eb] text-[#2563eb] bg-blue-50' : 'border-black/20 text-[#666]'}`}>
                      <SlidersHorizontal size={12} />
                    </button>
                  )}
                  {/* Which priced part this surface belongs to. Only once a
                      split exists — an unsplit quote has one price and
                      nothing to choose between. */}
                  {entry.inc && parts && parts.length > 0 && onAssignPart && (() => {
                    const mine = parts.find(p => p.keys.includes(s.key))
                    return (
                      <select value={mine?.id ?? ''}
                        onChange={e => onAssignPart(s.key, e.target.value)}
                        title="Which priced part of the quote this surface belongs to"
                        className={`px-1.5 py-1 text-[11px] border rounded bg-white max-w-[130px] ${
                          mine ? 'border-[#2563eb] text-[#2563eb] font-semibold' : 'border-[#f59e0b] text-[#92400e]'}`}>
                        <option value="">Not in a part</option>
                        {parts.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
                      </select>
                    )
                  })()}
                  {entry.inc && mixed && hasMixedCoats(value, s.key) && (
                    <span title="The lines of this substrate are not all coated the same way"
                      className="text-[10px] font-semibold text-[#92400e] bg-[#fef3c7] rounded-[5px] px-1.5 py-0.5 whitespace-nowrap">
                      mixed coats
                    </span>
                  )}
                  {/* Copy this substrate into one of your own. Always visible,
                      not on hover: on a phone there is no hover, and this list
                      is read on one. */}
                  {editable && (
                    <button onClick={() => openCopy(s.key)}
                      title={`Add a substrate of your own, starting from ${s.label}`}
                      className="px-2 py-1 rounded-[7px] border border-black/20 text-[#666] hover:text-[#2563eb] hover:border-[#2563eb]">
                      <Copy size={12} />
                    </button>
                  )}
                  {entry.inc && (
                    <button onClick={() => addLine(s.key)}
                      className="px-2.5 py-1 border-[1.5px] border-dashed border-[#2563eb] rounded-[7px] text-[11px] text-[#2563eb] font-semibold whitespace-nowrap">
                      + Add type
                    </button>
                  )}
                </div>

                {entry.inc && (
                  <div className="mt-2 flex flex-col gap-1.5">
                    {entry.lines.map(l => (
                      <div key={l.id} className="bg-[#f8f8f6] rounded-lg px-2 py-1.5">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {/* Existing or new. On a renovation this is the field
                            that decides whether the line gets a primer, so it
                            sits first, before the type. */}
                        {mixed && (
                          <select value={l.cond ?? ''}
                            onChange={e => setLine(s.key, l.id, { cond: e.target.value as Condition })}
                            title="Existing surface to repaint, or new work to prime"
                            className={`px-1 py-1 text-[11px] border rounded bg-white ${
                              l.cond === 'new' ? 'border-[#2563eb] text-[#2563eb] font-semibold'
                                : l.cond === 'existing' ? 'border-[#0a7c4e] text-[#0a7c4e] font-semibold'
                                : 'border-black/20 text-[#999]'}`}>
                            <option value="">—</option>
                            <option value="existing">Existing</option>
                            <option value="new">New</option>
                          </select>
                        )}
                        {/* Combo box — pick a preset type or type a new one */}
                        <input list={s.typeOpts.length ? `types-${s.key}` : undefined}
                          value={l.type} placeholder={s.typeOpts.length ? 'Type… (or enter your own)' : 'Type / detail'}
                          onChange={e => setLine(s.key, l.id, { type: e.target.value })}
                          className="px-1.5 py-1 text-[11px] bg-white border border-black/20 rounded min-w-[130px] flex-1" />
                        {s.typeOpts.length > 0 && (
                          <datalist id={`types-${s.key}`}>
                            {s.typeOpts.map(t => <option key={t} value={t} />)}
                          </datalist>
                        )}
                        <input type="number" min={0} step="any" value={l.qty || ''} placeholder="0"
                          onChange={e => setLine(s.key, l.id, { qty: parseFloat(e.target.value) || 0 })}
                          className="w-16 px-1.5 py-1 text-right font-mono text-[11px] bg-white border border-black/20 rounded" />
                        <span className="text-[10px] text-[#999] w-9">{unitLabel(s.unit)}</span>
                        <input value={l.notes} placeholder="Notes…"
                          onChange={e => setLine(s.key, l.id, { notes: e.target.value })}
                          className="flex-1 min-w-[90px] px-1.5 py-1 text-[11px] bg-white border border-black/20 rounded" />
                        {mixed && showCoating && (
                          <button onClick={() => toggleLine(l.id)}
                            title={l.coat ? 'This line has its own coating' : 'Give this line its own coating'}
                            className={`px-1.5 py-1 rounded border text-[10px] ${
                              l.coat ? 'border-[#2563eb] text-[#2563eb] bg-blue-50 font-semibold'
                                : openLine.has(l.id) ? 'border-[#2563eb] text-[#2563eb]'
                                : 'border-black/20 text-[#999]'}`}>
                            <SlidersHorizontal size={11} />
                          </button>
                        )}
                        {entry.lines.length > 1 && (
                          <button onClick={() => delLine(s.key, l.id)} className="text-[#c0392b]"><Trash2 size={12} /></button>
                        )}
                      </div>

                      {/* What this line is actually painted with: the
                          substrate's settings, then whatever the condition
                          implies, then anything set here. Shown as the
                          resolved figures rather than the override alone, so
                          there is no guessing what a blank field inherits. */}
                      {mixed && showCoating && (openLine.has(l.id) || l.coat) && (() => {
                        const lc = lineCoat(value, s.key, l)
                        const over = (k: keyof CoatSettings) => l.coat && k in l.coat
                        return (
                          <div className="mt-1.5 flex flex-wrap items-end gap-2 border-t border-black/[0.06] pt-1.5">
                            {([
                              ['Undercoat', lc.uc, UC_OPTS, 'uc'],
                              ['UC application', lc.ucApp, APP_OPTS, 'ucApp'],
                              ['Finish', lc.fin, FINISH_OPTS, 'fin'],
                            ] as [string, string, string[], keyof CoatSettings][]).map(([label, val, opts, k]) => (
                              <div key={label}>
                                <div className={`text-[9px] mb-0.5 ${over(k) ? 'text-[#2563eb] font-semibold' : 'text-[#999]'}`}>{label}</div>
                                <select value={val}
                                  onChange={e => setLineCoat(s.key, l, { [k]: e.target.value } as Partial<CoatSettings>)}
                                  className={`text-[11px] px-1 py-0.5 border rounded bg-white ${over(k) ? 'border-[#2563eb]' : 'border-black/20'}`}>
                                  {opts.map(o => <option key={o}>{o}</option>)}
                                </select>
                              </div>
                            ))}
                            {([
                              ['UC coats', lc.ucCoats, 0, 3, 'ucCoats'],
                              ['Top coats', lc.topCoats, 1, 4, 'topCoats'],
                            ] as [string, number, number, number, keyof CoatSettings][]).map(([label, val, min, max, k]) => (
                              <div key={label}>
                                <div className={`text-[9px] mb-0.5 ${over(k) ? 'text-[#2563eb] font-semibold' : 'text-[#999]'}`}>{label}</div>
                                <input type="number" min={min} max={max} value={val}
                                  onChange={e => setLineCoat(s.key, l, {
                                    [k]: Math.max(min, Math.min(max, parseInt(e.target.value) || min)),
                                  } as Partial<CoatSettings>)}
                                  className={`w-12 text-[11px] px-1 py-0.5 border rounded bg-white ${over(k) ? 'border-[#2563eb]' : 'border-black/20'}`} />
                              </div>
                            ))}
                            {l.coat && (
                              <button onClick={() => setLine(s.key, l.id, { coat: undefined })}
                                className="text-[10px] text-[#666] underline pb-1">
                                follow the substrate
                              </button>
                            )}
                          </div>
                        )
                      })()}
                      </div>
                    ))}
                  </div>
                )}

                {entry.inc && showCoating && openCoat.has(s.key) && (() => {
                  const c = entry.coat ?? defaultCoat(s)
                  return (
                    <div className="mt-2 flex flex-wrap gap-2 bg-[#f9f8f5] border-t border-black/[0.06] px-2 py-2 rounded-lg">
                      {([
                        ['Application', c.app, APP_OPTS, (v: string) => setCoat(s.key, { app: v })],
                        ['Undercoat', c.uc, UC_OPTS, (v: string) => setCoat(s.key, { uc: v })],
                        ['UC Application', c.ucApp, APP_OPTS, (v: string) => setCoat(s.key, { ucApp: v })],
                        ['Finish', c.fin, FINISH_OPTS, (v: string) => setCoat(s.key, { fin: v })],
                        ['Colour change', c.colour, COLOUR_OPTS, (v: string) => setCoat(s.key, { colour: v })],
                      ] as [string, string, string[], (v: string) => void][]).map(([label, val, opts, set]) => (
                        <div key={label}>
                          <div className="text-[10px] text-[#666] mb-0.5">{label}</div>
                          <select value={val} onChange={e => set(e.target.value)}
                            className="text-[11px] px-1.5 py-1 border border-black/20 rounded bg-white focus:outline-none">
                            {opts.map(o => <option key={o}>{o}</option>)}
                          </select>
                        </div>
                      ))}
                      {([
                        ['UC coats', c.ucCoats, 0, 3, (n: number) => setCoat(s.key, { ucCoats: n })],
                        ['Top coats', c.topCoats, 1, 4, (n: number) => setCoat(s.key, { topCoats: n })],
                      ] as [string, number, number, number, (n: number) => void][]).map(([label, val, min, max, set]) => (
                        <div key={label}>
                          <div className="text-[10px] text-[#666] mb-0.5">{label}</div>
                          <input type="number" min={min} max={max} value={val}
                            onChange={e => set(Math.max(min, Math.min(max, parseInt(e.target.value) || min)))}
                            className="w-14 text-[11px] px-1.5 py-1 border border-black/20 rounded bg-white focus:outline-none" />
                        </div>
                      ))}
                    </div>
                  )
                })()}
              </div>
            )
          })}

          {editable && (draft?.at === group ? (
            <NewSubstrate draft={draft.d} copiedFrom={draft.from}
              saving={cat.saving} error={cat.ready ? cat.error : 'Settings have not loaded yet'}
              onChange={d => setDraft({ ...draft, d })}
              onSave={saveDraft} onCancel={() => setDraft(null)} />
          ) : (
            <button onClick={() => setDraft({ d: blankDraft(group), at: group })}
              className="w-full border border-dashed border-[#2563eb] border-t-0 px-3 py-1.5 text-[11px] text-[#2563eb] font-semibold flex items-center justify-center gap-1">
              <Plus size={12} /> New {group.toLowerCase()} substrate
            </button>
          ))}
        </div>
      ))}
    </div>
  )
}
