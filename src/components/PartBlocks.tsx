// One block per priced part, inside a step.
//
// "Separate prices" used to divide only the substrates, and every step after
// it asked one question for the whole site. With the parts shown here instead,
// the interior and the exterior each get their own answer in the same scroll,
// which is how they are actually quoted — you are looking at the inside and
// the outside of one house, not filling in a form twice.
//
// Each block says whether it is on the quote's settings or its own, because
// the whole risk of override-with-fallback is not being able to tell which.
// A field left alone keeps following the quote, so a change to the quote's
// own answer still reaches every part that never disagreed with it.

import type { ReactNode } from 'react'
import { RotateCcw } from 'lucide-react'
import { overriddenFields, type PartSettingsMap } from '@/lib/partSettings'

interface Props {
  parts: { id: string; label: string }[]
  settings: PartSettingsMap
  /** Hand a part back to the quote's settings. */
  onReset: (partId: string) => void
  /** Which of this block's fields this step is responsible for. */
  fields: string[]
  children: (partId: string, label: string) => ReactNode
}

export default function PartBlocks({ parts, settings, onReset, fields, children }: Props) {
  if (!parts.length) return null
  return (
    <div className="flex flex-col gap-2.5">
      {parts.map(p => {
        // Only this step's fields: a block in Condition should not claim to be
        // "on its own settings" because somebody changed its overhead.
        const mine = overriddenFields(settings, p.id).filter(f => fields.includes(f))
        return (
          <div key={p.id}
            className={`rounded-lg border p-2.5 ${mine.length ? 'border-blue-300 bg-blue-50/40' : 'border-gray-200 bg-[#fafaf8]'}`}>
            <div className="flex items-center gap-2 mb-2 flex-wrap">
              <span className="text-[12px] font-bold text-gray-900">{p.label}</span>
              {mine.length ? (
                <>
                  <span className="text-[10px] font-semibold text-[#1e40af] bg-[#dbeafe] rounded px-1.5 py-0.5">
                    {mine.length} of its own
                  </span>
                  <button onClick={() => onReset(p.id)}
                    title="Use the quote's settings for this part again"
                    className="flex items-center gap-1 text-[10px] text-gray-500 hover:text-gray-800">
                    <RotateCcw size={10} /> use the quote's
                  </button>
                </>
              ) : (
                <span className="text-[10px] text-gray-500">same as the quote</span>
              )}
            </div>
            {children(p.id, p.label)}
          </div>
        )
      })}
    </div>
  )
}
