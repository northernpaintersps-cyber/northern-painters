// The box everything in this app sits in, and the two buttons and the section
// title that go with it.
//
// These were written out in every page: the surface classes 56 times across
// 29 files, the Card component itself six times (identical bar its padding),
// the section title four times and the button classes eight. Nothing here is
// clever — it is a white box with a border — which is exactly why it drifted:
// a border that reads black/[0.12] in one place and black/20 in another is
// not a thing anybody notices while doing something else.
//
// Two surfaces rather than one with a padding flag. Tailwind resolves two
// conflicting classes by the order they sit in the stylesheet and not by the
// order you wrote them, so a default padding that call sites override is a
// coin toss. A Card has padding; a Surface is the bare box, for the lists
// that pad their own cells.

import type { ReactNode } from 'react'

/** The box: white, hairline border, soft corner. Nothing about spacing. */
export const SURFACE = 'bg-white border border-black/[0.12] rounded-xl'

/** A section heading, with no spacing of its own. */
export const CT_BASE = 'text-[13px] font-bold'

/** The same heading with the spacing most sections want under it. */
export const CT = CT_BASE + ' mb-2.5'

/** The small bordered icon button that sits beside a row's text. */
export const ICON_BTN =
  'ml-1 px-1.5 py-1 rounded-md bg-white border border-black/20 hover:bg-[#f5f4f0] align-middle'

/** The labelled button at the top of a panel — "Add", "Load", "Estimate". */
export const TOOL_BTN =
  'flex items-center gap-1.5 px-2.5 py-1.5 text-[12px] bg-white border border-black/20 rounded-lg hover:bg-[#f5f4f0]'

/** A bordered button with a plain label and no icon slot. */
export const PLAIN_BTN =
  'px-2.5 py-1.5 text-[13px] bg-white border border-black/20 rounded-lg hover:bg-[#f5f4f0]'

interface BoxProps {
  children: ReactNode
  className?: string
}

/** The bare box. Spacing is the caller's, because only it knows the layout. */
export function Surface({ children, className = '' }: BoxProps) {
  return <div className={`${SURFACE} ${className}`}>{children}</div>
}

/** The ordinary padded panel: what most of the app's sections are. */
export function Card({ children, className = '' }: BoxProps) {
  return <div className={`${SURFACE} p-4 mb-3.5 ${className}`}>{children}</div>
}
