// Picking files out of Google Drive.
//
// A Drive file is not always a file. A Doc, a Sheet or a Slide deck has no
// bytes to download — it has to be exported — and the two cases need
// different URLs, different names and different types. Get it wrong and the
// download is a 404, or a Doc arrives with no extension and is read as a
// photograph.
//
// The window-opening half cannot be tested. This is everything that can be.

import {
  driveConfigured, isGoogleNative, downloadUrl, fileNameFor, localMimeFor,
  tokenValid, tokenExpiry, driveError, DRIVE_SCOPE, PICKER_MIME,
} from '@/lib/googleDrive'

let fail = 0
const ok = (c: boolean, m: string) => { if (!c) { fail++; console.log('FAIL', m) } else console.log('ok  ', m) }
const eq = (a: unknown, b: unknown, m: string) =>
  ok(JSON.stringify(a) === JSON.stringify(b), `${m}${JSON.stringify(a) === JSON.stringify(b) ? '' : ` — got ${JSON.stringify(a)}`}`)

const DOC = 'application/vnd.google-apps.document'

// ── Set up, or not ──────────────────────────────────────────
{
  ok(driveConfigured({ clientId: 'x.apps.googleusercontent.com', apiKey: 'AIza' }), 'both halves present')
  ok(!driveConfigured({ clientId: 'x', apiKey: '' }), 'a client id alone cannot open the Picker')
  ok(!driveConfigured({ clientId: '', apiKey: 'AIza' }), 'and a key alone cannot sign in')
  ok(!driveConfigured({ clientId: '   ', apiKey: 'AIza' }), 'whitespace is not a client id')
  ok(!driveConfigured(null), 'nothing configured is not configured')
}

// ── Native files have to be exported ────────────────────────
{
  ok(isGoogleNative(DOC), 'a Doc is native')
  ok(!isGoogleNative('application/pdf'), 'a PDF is not')
  ok(!isGoogleNative(''), 'and neither is nothing')

  ok(downloadUrl('abc', 'application/pdf').includes('alt=media'),
     'an ordinary file is downloaded directly')
  ok(downloadUrl('abc', DOC).includes('/export'),
     'a Doc is exported, because downloading it directly is a 404')
  ok(downloadUrl('abc', DOC).includes(encodeURIComponent('application/pdf')),
     'as a PDF, which this app can already read')

  // An id is Google's, but it goes into a URL, so it is encoded like anything else.
  ok(downloadUrl('a/b?c', 'application/pdf').includes('a%2Fb%3Fc'),
     'the id is encoded rather than pasted into the path')
}

// ── What the file is called, and what it is ────────────────
{
  eq(fileNameFor('Ridge Rd plans', DOC), 'Ridge Rd plans.pdf',
     'an exported Doc gets the extension it actually has')
  eq(fileNameFor('Already.pdf', DOC), 'Already.pdf', 'and is not given it twice')
  eq(fileNameFor('south wall.jpg', 'image/jpeg'), 'south wall.jpg', 'an ordinary file keeps its name')
  eq(fileNameFor('', 'image/jpeg'), 'Drive file',
     'a file with no name still gets one — the handlers report failures by name')

  eq(localMimeFor(DOC), 'application/pdf', 'the bytes that arrive are a PDF, whatever Drive called it')
  eq(localMimeFor('image/png'), 'image/png', 'and an image is an image')
  eq(localMimeFor(''), 'application/octet-stream',
     'an unknown type is said to be unknown rather than left empty, which reads as a photo downstream')
}

// ── The token ───────────────────────────────────────────────
{
  const now = 1_000_000
  ok(tokenValid({ value: 'a', expires: now + 120_000 }, now), 'a live token is live')
  ok(!tokenValid({ value: 'a', expires: now - 1 }, now), 'an expired one is not')
  ok(!tokenValid({ value: 'a', expires: now + 5_000 }, now),
     'nor is one with five seconds left — a download started on it fails as a 401, '
     + 'which reads as "Drive is broken" rather than "sign in again"')
  ok(!tokenValid({ value: '', expires: now + 999_999 }, now), 'an empty token is no token')
  ok(!tokenValid(null, now), 'and neither is none')

  eq(tokenExpiry(3600, now), now + 3_600_000, 'an hour is an hour')
  eq(tokenExpiry(undefined, now), now + 3_600_000, 'a missing expiry falls back to the usual hour')
  eq(tokenExpiry('bad', now), now + 3_600_000, 'and so does junk, rather than NaN')
}

// ── What goes wrong, in words ───────────────────────────────
{
  eq(driveError({ type: 'popup_closed' }), '',
     'closing the window is not an error and must not raise a message')
  eq(driveError({ error: 'access_denied' }), '', 'and neither is declining')
  ok(driveError({ error: 'invalid_client' }).includes('Authorised JavaScript origins'),
     'a rejected origin says which console setting to look at')
  ok(driveError({ error: 'insufficient scope' }).toLowerCase().includes('picker'),
     'and a refused scope says which APIs have to be enabled')
  ok(driveError(new Error('network down')).includes('network down'), 'anything else is passed through')
  ok(driveError(null).length > 0, 'and nothing at all still says something')
}

// ── What is asked for ───────────────────────────────────────
{
  ok(DRIVE_SCOPE.endsWith('drive.readonly'),
     'read-only: the app never needs to write to Drive, so it never asks to')
  ok(PICKER_MIME.includes('application/pdf') && PICKER_MIME.includes('image/jpeg'),
     'the Picker offers what the app can actually read')
  ok(!PICKER_MIME.includes('video/'),
     'and not video, which the takeoff and scope passes cannot use')
}

console.log(fail ? `\n${fail} FAILED` : '\nall passed')
process.exit(fail ? 1 : 0)
