// Two quotes being built side by side, in one builder.
//
// A client asks for the interior and the exterior priced separately and means
// it: different substrates, a different programme, a price each. The split
// that already exists divides one finished build between parts. This is the
// other thing — each section is a whole build of its own, from the first step
// to the locked price, and they meet only in the document.
//
// Switching tabs puts the whole builder away and takes another one out, so
// the bar has to say plainly which build is on screen and what each of the
// others came to. An estimator who cannot tell which section they are typing
// into will type into the wrong one.

import { useState } from 'react'
import { Plus, X, Pencil, Check } from 'lucide-react'
import type { QuoteSection } from '@/lib/quoteSections'
import { fmtCurrency } from '@/lib/utils'

interface Props {
  sections: QuoteSection[]
  activeId: string
  /** What the section on screen has come to right now. */
  livePrice: number
  onSelect: (id: string) => void
  onAdd: () => void
  onRename: (id: string, label: string) => void
  onRemove: (id: string) => void
}

export default function QuoteSectionTabs({
  sections, activeId, livePrice, onSelect, onAdd, onRename, onRemove,
}: Props) {
  const [editing, setEditing] = useState('')
  const [draft, setDraft] = useState('')

  if (!sections.length) return null

  const total = sections.reduce(
    (t, s) => t + (s.id === activeId ? livePrice : s.summary?.price ?? 0), 0)

  const commit = () => {
    if (editing && draft.trim()) onRename(editing, draft.trim())
    setEditing('')
  }

  return (
    <div className="mb-4 bg-white border border-gray-200 rounded-xl p-2">
      <div className="flex items-center gap-1.5 flex-wrap">
        {sections.map(s => {
          const on = s.id === activeId
          const price = on ? livePrice : s.summary?.price ?? 0
          return (
            <div key={s.id}
              className={`flex items-center gap-1 rounded-lg border px-2 py-1.5 ${
                on ? 'border-blue-500 bg-blue-50' : 'border-gray-200 bg-gray-50 hover:bg-gray-100'}`}>
              {editing === s.id ? (
                <>
                  <input value={draft} autoFocus
                    onChange={e => setDraft(e.target.value)}
                    onKeyDown={e => { if (e.key === 'Enter') commit(); if (e.key === 'Escape') setEditing('') }}
                    className="w-28 bg-white border border-gray-200 rounded px-1.5 py-0.5 text-[13px] focus:outline-none focus:ring-1 focus:ring-blue-500" />
                  <button onClick={commit} className="text-blue-600" title="Rename"><Check size={13} /></button>
                </>
              ) : (
                <>
                  <button onClick={() => onSelect(s.id)} className="text-left">
                    <span className={`block text-[13px] font-semibold ${on ? 'text-blue-800' : 'text-gray-700'}`}>
                      {s.label}
                    </span>
                    {/* A section with no price yet says so, rather than
                        showing $0 and reading as free work. */}
                    <span className={`block text-[11px] ${price > 0 ? 'text-gray-600' : 'text-amber-700'}`}>
                      {price > 0 ? fmtCurrency(price, 0) : 'no price yet'}
                    </span>
                  </button>
                  {on && (
                    <button onClick={() => { setEditing(s.id); setDraft(s.label) }}
                      className="text-gray-400 hover:text-gray-700" title="Rename section">
                      <Pencil size={12} />
                    </button>
                  )}
                  {sections.length > 1 && (
                    <button onClick={() => onRemove(s.id)}
                      className="text-gray-400 hover:text-red-600" title="Remove section">
                      <X size={13} />
                    </button>
                  )}
                </>
              )}
            </div>
          )
        })}

        <button onClick={onAdd}
          className="flex items-center gap-1 px-2 py-1.5 border border-dashed border-gray-300 rounded-lg text-[12px] text-gray-600 hover:bg-gray-50">
          <Plus size={13} /> Add section
        </button>

        <span className="ml-auto text-[12px] text-gray-600 pr-1">
          Quote total <strong className="text-gray-900">{fmtCurrency(total, 0)}</strong> ex GST
        </span>
      </div>

      <p className="mt-1.5 px-1 text-[11px] text-gray-500">
        Each section is its own build — substrates, programme, hours, materials and locked
        price. The PDF prints one price line per section, with the schedule, scope and terms
        merged into one document.
      </p>
    </div>
  )
}
