// The form that adds a substrate without leaving the quote.
//
// Deliberately the same five fields as the Settings card — name, unit, group
// and the two rates — because a substrate added here must be the same thing as
// one added there, and a second, friendlier shape of the same record is how
// the two drift apart. Everything else a substrate can carry (default product,
// method, finish, preset types) is inherited when you copy one and left to
// Settings otherwise.

import { Check, X, AlertTriangle } from 'lucide-react'
import { GROUPS, unitLabel, type SubUnit, type SubGroup } from '@/lib/substrates'
import { defaultArea } from '@/lib/customSubstrates'
import type { SubstrateDraft } from '@/lib/useSubstrateCatalogue'

const UNITS: SubUnit[] = ['sqm', 'lm', 'qty']
const IN = 'px-1.5 py-1 text-[11px] bg-white border border-black/20 rounded focus:outline-none focus:ring-1 focus:ring-blue-500'
const LB = 'text-[9px] text-[#666] mb-0.5'

export default function NewSubstrate({
  draft, copiedFrom, saving, error, onChange, onSave, onCancel,
}: {
  draft: SubstrateDraft
  /** The label it was copied from, when it was — named so it is clear what the rates came from. */
  copiedFrom?: string
  saving: boolean
  error: string
  onChange: (d: SubstrateDraft) => void
  onSave: () => void
  onCancel: () => void
}) {
  const set = (patch: Partial<SubstrateDraft>) => onChange({ ...draft, ...patch })
  const num = (v: string) => (v.trim() === '' ? null : Number(v))
  const name = draft.label.trim()
  // A name that is only a copy's original is not yet a name of its own.
  const unnamed = !name || (!!copiedFrom && name === copiedFrom)

  return (
    <div className="border border-[#2563eb] border-t-0 bg-blue-50/60 px-3 py-2.5">
      <div className="text-[11px] font-semibold text-[#1e40af] mb-1.5">
        {copiedFrom ? `Copy of ${copiedFrom}` : 'New substrate'}
        <span className="font-normal text-[#666]">
          {copiedFrom
            ? ' — its unit, rates and defaults are already filled in. Give it its own name.'
            : ' — name, unit and group are all that is required.'}
        </span>
      </div>

      <div className="flex flex-wrap items-end gap-2">
        <div className="flex flex-col">
          <div className={LB}>Name</div>
          <input autoFocus value={draft.label} placeholder="e.g. Shade sail posts"
            onChange={e => set({ label: e.target.value })}
            onKeyDown={e => {
              if (e.key === 'Enter' && !unnamed) onSave()
              if (e.key === 'Escape') onCancel()
            }}
            className={`${IN} w-48`} />
        </div>
        <div className="flex flex-col">
          <div className={LB}>Unit</div>
          <select value={draft.unit} onChange={e => set({ unit: e.target.value as SubUnit })} className={IN}>
            {UNITS.map(u => <option key={u} value={u}>{unitLabel(u)}</option>)}
          </select>
        </div>
        <div className="flex flex-col">
          <div className={LB}>Group</div>
          <select value={draft.group} onChange={e => set({ group: e.target.value as SubGroup })} className={IN}>
            {GROUPS.map(g => <option key={g} value={g}>{g}</option>)}
          </select>
        </div>
        <div className="flex flex-col">
          <div className={LB}>m² per unit</div>
          <input type="number" step="0.01" min={0} value={draft.areaPerUnit ?? ''}
            placeholder={String(defaultArea(draft.unit) || '—')}
            onChange={e => set({ areaPerUnit: num(e.target.value) })} className={`${IN} w-16 text-right font-mono`} />
        </div>
        <div className="flex flex-col">
          <div className={LB}>Hrs per unit</div>
          <input type="number" step="0.001" min={0} value={draft.hoursPerUnit ?? ''} placeholder="—"
            onChange={e => set({ hoursPerUnit: num(e.target.value) })} className={`${IN} w-16 text-right font-mono`} />
        </div>
        <button onClick={onSave} disabled={unnamed || saving}
          className="flex items-center gap-1 text-[11px] font-semibold bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white px-2.5 py-1.5 rounded-[7px]">
          <Check size={12} /> {saving ? 'Saving…' : 'Add'}
        </button>
        <button onClick={onCancel} disabled={saving}
          className="flex items-center gap-1 text-[11px] text-[#666] px-2 py-1.5">
          <X size={12} /> Cancel
        </button>
      </div>

      {(draft.hoursPerUnit ?? 0) <= 0 && (
        <div className="flex items-center gap-1 text-[10px] text-amber-700 mt-1.5">
          <AlertTriangle size={10} className="shrink-0" />
          No hours figure — this substrate adds nothing to the estimated labour. Price it on the
          quote, or fill the number in.
        </div>
      )}
      {error && <div className="text-[10px] text-red-600 mt-1.5">{error}</div>}
      <div className="text-[10px] text-[#666] mt-1">
        Saved to your catalogue, so it appears here, in the site visit and in the AI takeoff from
        now on. Edit or remove it in Settings.
      </div>
    </div>
  )
}
