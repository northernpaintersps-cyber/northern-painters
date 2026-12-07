// Picking files out of Google Drive, from inside the app.
//
// The plans for a job are in Drive, and until now the only way to reach them
// was the phone's own document picker — which lists Drive as a provider but
// cannot search it, and on a desktop does not offer it at all.
//
// This is Google's Picker: a real Drive browser, same on a laptop and a
// phone. It runs entirely in the browser, which matters because this app has
// no backend to hold a client secret. The flow is the one Google intends for
// that case: an implicit token from Google Identity Services, scoped to
// reading Drive, held in memory for the hour it lasts and never stored.
//
// A picked file is downloaded and handed to the same code that takes a file
// from the camera or the disk, so nothing downstream knows where it came from.
//
// The pure half lives here and is tested. The half that loads Google's
// scripts and opens their window cannot be, and is kept as thin as possible.

/** Google's own scripts. Only these two origins are contacted. */
export const GIS_SRC = 'https://accounts.google.com/gsi/client'
export const GAPI_SRC = 'https://apis.google.com/js/api.js'

/**
 * Read-only, and nothing else.
 *
 * `drive.file` would be narrower still, but it only grants what the app
 * itself created — which is nothing — so the Picker would show a Drive with
 * no files in it.
 */
export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.readonly'

/** What the app can actually read: photographs, plans, and scans. */
export const PICKER_MIME = [
  'image/jpeg', 'image/png', 'image/webp', 'image/heic',
  'application/pdf',
  'application/vnd.google-apps.document',
  'application/vnd.google-apps.spreadsheet',
  'application/vnd.google-apps.presentation',
  'application/vnd.google-apps.folder',
].join(',')

export interface DriveConfig {
  clientId: string
  apiKey: string
}

/** Both halves are needed: the client id signs in, the key opens the Picker. */
export const driveConfigured = (c: Partial<DriveConfig> | null | undefined): boolean =>
  !!(c?.clientId ?? '').trim() && !!(c?.apiKey ?? '').trim()

/**
 * A Google-native file — a Doc, a Sheet, a Slide deck — has no bytes to
 * download. It has to be exported to something, and PDF is the one format
 * all three produce that this app can already read.
 */
export const isGoogleNative = (mime: string): boolean =>
  (mime ?? '').startsWith('application/vnd.google-apps')

export const exportMimeFor = (_mime: string): string => 'application/pdf'

/** Where the bytes come from, exported or not. */
export function downloadUrl(id: string, mime: string): string {
  const safe = encodeURIComponent(id)
  return isGoogleNative(mime)
    ? `https://www.googleapis.com/drive/v3/files/${safe}/export`
      + `?mimeType=${encodeURIComponent(exportMimeFor(mime))}`
    : `https://www.googleapis.com/drive/v3/files/${safe}?alt=media`
}

/**
 * What the downloaded file is called.
 *
 * An exported Doc arrives as a PDF whatever Drive calls it, and a name with
 * no extension reaches the rest of the app as a file of unknown type — which
 * is how a plan ends up being treated as a photograph.
 */
export function fileNameFor(name: string, mime: string): string {
  const base = (name ?? '').trim() || 'Drive file'
  if (!isGoogleNative(mime)) return base
  return /\.pdf$/i.test(base) ? base : `${base}.pdf`
}

/** The MIME type the downloaded bytes actually carry. */
export const localMimeFor = (mime: string): string =>
  isGoogleNative(mime) ? exportMimeFor(mime) : (mime || 'application/octet-stream')

export interface DriveToken {
  value: string
  /** Epoch milliseconds. */
  expires: number
}

/**
 * A token good for at least another half-minute.
 *
 * The margin is the point: a token checked as valid and then used for a
 * download that starts twenty seconds later fails as a 401, and the failure
 * reads to the user as "Drive is broken" rather than "sign in again".
 */
export const tokenValid = (t: DriveToken | null | undefined, now = Date.now()): boolean =>
  !!t?.value && t.expires - now > 30_000

/** When a token Google says lasts `expiresIn` seconds runs out. */
export const tokenExpiry = (expiresIn: unknown, now = Date.now()): number => {
  const s = Number(expiresIn)
  return now + (Number.isFinite(s) && s > 0 ? s : 3600) * 1000
}

/** A readable reason, from whatever Google handed back. */
export function driveError(e: any): string {
  const raw = e?.error ?? e?.message ?? e
  const text = typeof raw === 'string' ? raw : JSON.stringify(raw ?? '')
  if (/popup_closed|access_denied|user_cancel/i.test(text)) return ''
  if (/idpiframe|origin|invalid_client|unregistered/i.test(text)) {
    return 'Google would not accept this site. Check the OAuth client in the Google Cloud console '
      + 'lists this exact address under Authorised JavaScript origins.'
  }
  if (/403|insufficient|scope/i.test(text)) {
    return 'Google refused the request. The Drive API and the Picker API both have to be enabled '
      + 'on the project the client id belongs to.'
  }
  return text ? `Google Drive: ${text}` : 'Google Drive could not be reached.'
}

// ── The half that talks to Google ───────────────────────────
// Untestable by construction: it loads scripts from another origin and opens
// a window. Kept thin so that is all it is.

const loaded = new Map<string, Promise<void>>()

export function loadScript(src: string): Promise<void> {
  const already = loaded.get(src)
  if (already) return already
  const p = new Promise<void>((resolve, reject) => {
    const el = document.createElement('script')
    el.src = src
    el.async = true
    el.onload = () => resolve()
    el.onerror = () => { loaded.delete(src); reject(new Error(`Could not load ${src}`)) }
    document.head.appendChild(el)
  })
  loaded.set(src, p)
  return p
}

let token: DriveToken | null = null

/** Forget the token — for signing out of Drive without signing out of the app. */
export const forgetDriveToken = () => { token = null }

export const haveDriveToken = () => tokenValid(token)

/**
 * An access token, asking Google for one only when there is not a live one.
 *
 * Held in memory alone. A Drive token in localStorage is a token that
 * outlives the tab, survives a shared computer, and is readable by anything
 * that can run script on the page.
 */
export async function driveToken(clientId: string, force = false): Promise<string> {
  if (!force && tokenValid(token)) return token!.value
  await loadScript(GIS_SRC)
  const google = (window as any).google
  if (!google?.accounts?.oauth2) throw new Error('Google sign-in did not load.')

  return new Promise<string>((resolve, reject) => {
    const client = google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: DRIVE_SCOPE,
      callback: (res: any) => {
        if (res?.error || !res?.access_token) { reject(res ?? new Error('No token')); return }
        token = { value: res.access_token, expires: tokenExpiry(res.expires_in) }
        resolve(token.value)
      },
      error_callback: (err: any) => reject(err),
    })
    client.requestAccessToken({ prompt: force ? 'consent' : '' })
  })
}

/** Open the Picker. Resolves with what was chosen, or [] if it was closed. */
export async function pickFromDrive(
  cfg: DriveConfig, { multiple = true } = {},
): Promise<Array<{ id: string; name: string; mimeType: string }>> {
  const access = await driveToken(cfg.clientId)
  await loadScript(GAPI_SRC)
  const gapi = (window as any).gapi
  await new Promise<void>((resolve, reject) =>
    gapi.load('picker', { callback: () => resolve(), onerror: () => reject(new Error('Picker did not load.')) }))

  const picker = (window as any).google.picker
  return new Promise(resolve => {
    const view = new picker.DocsView(picker.ViewId.DOCS)
      .setIncludeFolders(true)
      .setSelectFolderEnabled(false)
    const builder = new picker.PickerBuilder()
      .setOAuthToken(access)
      .setDeveloperKey(cfg.apiKey)
      .addView(view)
      .addView(new picker.DocsUploadView())
      .setCallback((data: any) => {
        if (data.action === picker.Action.PICKED) {
          resolve((data.docs ?? []).map((d: any) => ({ id: d.id, name: d.name, mimeType: d.mimeType })))
        } else if (data.action === picker.Action.CANCEL) {
          resolve([])
        }
      })
    if (multiple) builder.enableFeature(picker.Feature.MULTISELECT_ENABLED)
    builder.build().setVisible(true)
  })
}

/**
 * Download picked files as Files, ready for the handlers that already take
 * one from the camera or the disk.
 *
 * One that will not download is skipped rather than failing the batch: nine
 * plans beat none because the tenth was a shortcut to somebody else's folder.
 */
export async function downloadDriveFiles(
  docs: Array<{ id: string; name: string; mimeType: string }>, clientId: string,
): Promise<{ files: File[]; failed: string[] }> {
  const access = await driveToken(clientId)
  const files: File[] = []
  const failed: string[] = []

  for (const d of docs) {
    try {
      const res = await fetch(downloadUrl(d.id, d.mimeType), {
        headers: { Authorization: `Bearer ${access}` },
      })
      if (!res.ok) { failed.push(d.name); continue }
      const blob = await res.blob()
      files.push(new File([blob], fileNameFor(d.name, d.mimeType), { type: localMimeFor(d.mimeType) }))
    } catch { failed.push(d.name) }
  }
  return { files, failed }
}
