// Adding a substrate from where you are standing.
//
// The catalogue itself lives in lib/substrates (shipped) and
// lib/customSubstrates (yours, stored in the business settings JSON). Both
// were only reachable from Settings, which is the wrong place: you find out
// that a substrate is missing while you are measuring it, and walking to
// Settings to add it means leaving a half-built quote.
//
// So this is the one write path for your own substrates, usable from any
// screen that shows the picker. It saves the whole settings row, because that
// is how the row is stored — read what is there, change one field, write it
// back — and it re-registers the catalogue before the refetch lands so the new
// substrate is tickable immediately rather than after a round trip.

import { useMutation, useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/lib/auth'
import { useBusinessSettings } from '@/pages/SettingsPage'

import {
  registerCustomSubstrates, keyFor, type CustomSubstrate, type SubstrateDraft,
} from '@/lib/customSubstrates'

export { draftFrom, blankDraft, type SubstrateDraft } from '@/lib/customSubstrates'

export interface SubstrateCatalogue {
  /** False until the settings row has loaded — nothing may be written before. */
  ready: boolean
  customs: CustomSubstrate[]
  /** Saves it and returns its key, so the caller can tick the new row. */
  add: (draft: SubstrateDraft) => Promise<string>
  saving: boolean
  error: string
}

export function useSubstrateCatalogue(): SubstrateCatalogue {
  const { data: biz } = useBusinessSettings()
  const { user } = useAuth()
  const qc = useQueryClient()
  const customs = biz?.custom_substrates ?? []

  const save = useMutation({
    mutationFn: async (next: CustomSubstrate[]) => {
      if (!biz || !user) throw new Error('Settings have not loaded yet')
      const { error } = await (supabase.from('np_settings') as any).upsert({
        key: 'business',
        user_id: user.id,
        value: { ...biz, custom_substrates: next },
        updated_at: new Date().toISOString(),
      })
      if (error) throw error
      // Before the refetch, so the row appears under the cursor that added it.
      registerCustomSubstrates(next)
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['np_settings_business'] }),
  })

  return {
    ready: !!biz,
    customs,
    saving: save.isPending,
    error: save.error ? String((save.error as Error).message ?? save.error) : '',
    add: async (draft: SubstrateDraft) => {
      const label = draft.label.trim()
      if (!label) throw new Error('A substrate needs a name')
      const key = keyFor(label, customs.map(c => c.key))
      await save.mutateAsync([...customs, { ...draft, label, key }])
      return key
    },
  }
}


