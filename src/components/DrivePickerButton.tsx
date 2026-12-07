// A button that opens Google Drive and hands back files.
//
// Everywhere files come into this app they arrive as a File — from the
// camera, the gallery, the disk. This does the same, so the handler on the
// other side neither knows nor cares that the plans came out of Drive.
//
// Hidden rather than broken when Drive has not been set up: a button that
// opens a Google error is worse than no button, and the settings page says
// what to do.

import { useState } from 'react'
import { HardDrive, Loader2 } from 'lucide-react'
import {
  driveConfigured, pickFromDrive, downloadDriveFiles, driveError, type DriveConfig,
} from '@/lib/googleDrive'

interface Props {
  config: Partial<DriveConfig> | null | undefined
  /** The picked files, downloaded and ready. */
  onFiles: (files: File[]) => void
  label?: string
  className?: string
  multiple?: boolean
}

export default function DrivePickerButton({ config, onFiles, label = 'Google Drive', className, multiple = true }: Props) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  if (!driveConfigured(config)) return null

  async function open() {
    setErr('')
    setBusy(true)
    try {
      const picked = await pickFromDrive(config as DriveConfig, { multiple })
      if (!picked.length) return          // closed without choosing
      const { files, failed } = await downloadDriveFiles(picked, (config as DriveConfig).clientId)
      if (files.length) onFiles(files)
      if (failed.length) {
        setErr(`Could not download ${failed.join(', ')} — open it in Drive and check you can read it.`)
      }
    } catch (e: any) {
      // A closed window is not a failure, and driveError says so with ''.
      const msg = driveError(e)
      if (msg) setErr(msg)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <button onClick={open} disabled={busy} className={className}
        title="Browse your Google Drive and bring files in">
        {busy ? <Loader2 size={13} className="animate-spin" /> : <HardDrive size={13} />} {label}
      </button>
      {err && <div className="text-[11px] text-[#b3261e] mt-1 basis-full">{err}</div>}
    </>
  )
}
