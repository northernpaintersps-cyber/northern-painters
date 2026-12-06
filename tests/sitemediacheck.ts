// Telling a video from a photograph.
//
// Every photo stored before video existed has no `kind` on it, so the kind is
// worked out rather than read. Get it wrong and a video renders as a broken
// image box, or a photograph as a player that will not play — and the row that
// has nothing to go on is the common case, not the edge case.
//
// Also protected here: the AI scope pass must never be handed a video. The
// model cannot watch one, so it would spend the upload on bytes it rejects.

import {
  kindOf, isVideo, isPdf, kindOfFile, storedExt, mediaProblem, photosOnly,
  mediaSummary, countMedia, stepIndex, swipeDir, extOf, MAX_VIDEO_BYTES,
} from '@/lib/siteMedia'

let fail = 0
const ok = (c: boolean, m: string) => { if (!c) { fail++; console.log('FAIL', m) } else console.log('ok  ', m) }
const eq = (a: unknown, b: unknown, m: string) =>
  ok(JSON.stringify(a) === JSON.stringify(b), `${m}${JSON.stringify(a) === JSON.stringify(b) ? '' : ` — got ${JSON.stringify(a)}`}`)

// ── What something is ───────────────────────────────────────
{
  eq(kindOf({ kind: 'video' }), 'video', 'a recorded kind is taken at its word')
  eq(kindOf({ kind: 'photo', path: 'a/b/c.mp4' }), 'photo',
     'and beats the extension, because the kind was recorded at upload and the name is a guess')

  eq(kindOf({ mime: 'video/quicktime' }), 'video', 'a mime type says it')
  eq(kindOf({ mime: 'image/jpeg' }), 'photo', 'both ways')

  eq(kindOf({ path: 'u/v/ph_1.mov' }), 'video', 'an extension says it when nothing else does')
  eq(kindOf({ path: 'u/v/ph_1.jpg' }), 'photo', 'both ways')
  eq(kindOf({ label: 'walkthrough.MP4' }), 'video', 'case does not matter, phones shout')

  eq(kindOf({ data: 'data:video/mp4;base64,AAAA' }), 'video', 'an inline video is one too')

  // The common case: everything stored before video existed.
  eq(kindOf({ id: 'ph_old', path: 'u/v/ph_old.jpg' } as any), 'photo',
     'a legacy row with no kind is a photograph')
  eq(kindOf({}), 'photo',
     'and so is a row with nothing to go on, because that is what every old row is')
  ok(!isVideo({ path: 'u/v/x.jpeg' }), 'a jpeg is never a video')
}

// ── Plans ───────────────────────────────────────────────────
{
  eq(kindOf({ mime: 'application/pdf' }), 'pdf', 'a PDF is its own kind, not a picture of one')
  eq(kindOf({ path: 'u/v/plans.PDF' }), 'pdf', 'by extension too')
  eq(kindOf({ data: 'data:application/pdf;base64,JVBER' }), 'pdf', 'and inline')
  ok(isPdf({ label: 'floor-plan.pdf' }) && !isVideo({ label: 'floor-plan.pdf' }),
     'a plan is a plan and not a video, which would render it as a player that will not play')
  eq(storedExt({ type: 'application/pdf', name: 'plans.pdf' }), 'pdf',
     'and it is stored as a PDF rather than re-encoded to JPEG, which would lose every page but one')
  eq(mediaProblem({ type: 'application/pdf', name: 'plans.pdf', size: 20e6 }), '',
     'a plan is not held to the video size limit')
}

// ── Signed links carry a query string ──────────────────────
{
  // A signed bucket URL is `…/ph_1.mp4?token=…`. Reading the extension off
  // the end of that gives "mp4?token=…" and the video renders as an image.
  eq(extOf('https://x.supabase.co/object/sign/np-photos/u/v/ph_1.mp4?token=abc.def'), 'mp4',
     'the extension is read before the query string, which a signed link always has')
  eq(kindOf({ path: 'u/v/ph_1.mp4?token=abc' }), 'video', 'so a signed video link is still a video')
}

// ── How it is stored ───────────────────────────────────────
{
  eq(storedExt({ type: 'image/png', name: 'wall.png' }), 'jpg',
     'a photo is re-encoded to JPEG on the way up, so it is stored as .jpg whatever it arrived as')
  eq(storedExt({ type: 'video/mp4', name: 'clip.mp4' }), 'mp4',
     'a video keeps its container, which is the only thing that says how to play it')
  eq(storedExt({ type: 'video/quicktime', name: 'IMG_0421.MOV' }), 'mov', 'an iPhone video included')
  eq(storedExt({ type: 'video/webm', name: 'no-extension-here' }), 'webm',
     'and falls back to the mime type when the name has no extension')
  eq(storedExt({ type: 'video/x-weird', name: 'odd' }), 'mp4',
     'an unknown container is stored as mp4 rather than with no extension at all')
}

// ── What is refused, and when ──────────────────────────────
{
  eq(mediaProblem({ type: 'image/jpeg', name: 'a.jpg', size: 9e9 }), '',
     'a huge photo is fine: it is shrunk before it is uploaded')
  ok(mediaProblem({ type: 'video/mp4', name: 'long.mp4', size: MAX_VIDEO_BYTES + 1 }).includes('long.mp4'),
     'an oversized video is refused by name, up front, rather than after the upload is waited out')
  eq(mediaProblem({ type: 'video/mp4', name: 'ok.mp4', size: MAX_VIDEO_BYTES - 1 }), '',
     'and one inside the limit is not')
  ok(mediaProblem({ type: 'video/mp4', name: 'long.mp4', size: MAX_VIDEO_BYTES * 2 }).includes('MB'),
     'the message says how big it is, so it is clear how much has to come off')
}

// ── The model is never sent a video ────────────────────────
{
  const items = [
    { id: 'a', path: 'u/v/a.jpg' },
    { id: 'b', path: 'u/v/b.mp4' },
    { id: 'c', kind: 'video' as const, path: 'u/v/c.jpg' },
    { id: 'd', mime: 'image/png' },
    { id: 'e', path: 'u/v/plans.pdf' },
  ]
  eq(photosOnly(items).map(m => m.id), ['a', 'd'],
     'only the stills go here — the model cannot watch a video, and a plan is sent to it as a document, not as an image')
  eq(photosOnly([]).map(m => m.id), [], 'and an empty set is not an error')
}

// ── What the rail says it holds ────────────────────────────
{
  const items = [{ path: 'a.jpg' }, { path: 'b.jpg' }, { path: 'c.mp4' }, { path: 'd.pdf' }]
  eq(countMedia(items), { photos: 2, videos: 1, pdfs: 1, total: 4 }, 'counted by kind')
  eq(mediaSummary(items), '2 photos · 1 video · 1 plan',
     'and said in words, each part plural on its own')
  eq(mediaSummary([{ path: 'a.jpg' }]), '1 photo', 'one photo is not "1 photos"')
  eq(mediaSummary([{ path: 'a.pdf' }, { path: 'b.pdf' }]), '2 plans', 'plans alone are counted too')
  eq(mediaSummary([{ path: 'a.mp4' }]), '1 video', 'and a rail of nothing but video does not claim photos')
  eq(mediaSummary([]), 'nothing yet', 'an empty rail says so rather than showing a bare separator')
}

// ── Moving through them ────────────────────────────────────
{
  eq(stepIndex(0, 3, -1), 2, 'back from the first wraps to the last')
  eq(stepIndex(2, 3, 1), 0, 'and forward from the last to the first')
  eq(stepIndex(0, 0, 1), 0, 'an empty rail stays put rather than producing NaN')
  eq(stepIndex(5, 3, 1), 0, 'an index past the end lands inside the set')

  eq(swipeDir(-80, 5), 1, 'a swipe left moves forward')
  eq(swipeDir(80, 5), -1, 'and a swipe right back')
  eq(swipeDir(-10, 2), 0, 'a tap is not a swipe')
  eq(swipeDir(-60, 120), 0,
     'and neither is a scroll down the page, which must not change the photo under the thumb')
}

console.log(fail ? `\n${fail} FAILED` : '\nall passed')
process.exit(fail ? 1 : 0)
