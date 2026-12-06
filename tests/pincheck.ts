// Getting back into the app with four digits.
//
// The thing being protected here is mostly the honesty of it. A PIN in a
// browser with no backend cannot be a credential, so what these assertions
// check is that it behaves like what it actually is: a lock on the screen
// that gives up and sends you to the password after a handful of wrong tries,
// that never stores the digits themselves, and that does not follow an
// account onto a device nobody unlocked.

import {
  checkPin, makePin, verifyPin, hashPin, tryPin,
  loadPin, savePin, clearPin, isUnlocked, markUnlocked, lockNow, shouldLock,
  attemptsLeft, MAX_ATTEMPTS, PIN_MIN,
} from '@/lib/pin'

let fail = 0
const ok = (c: boolean, m: string) => { if (!c) { fail++; console.log('FAIL', m) } else console.log('ok  ', m) }
const eq = (a: unknown, b: unknown, m: string) =>
  ok(JSON.stringify(a) === JSON.stringify(b), `${m}${JSON.stringify(a) === JSON.stringify(b) ? '' : ` — got ${JSON.stringify(a)}`}`)

// A browser's storage, enough of it to run against.
function stub() {
  const mk = () => {
    const m = new Map<string, string>()
    return {
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => { m.set(k, String(v)) },
      removeItem: (k: string) => { m.delete(k) },
      clear: () => m.clear(),
      get size() { return m.size },
    }
  }
  ;(globalThis as any).localStorage = mk()
  ;(globalThis as any).sessionStorage = mk()
}
stub()

const USER = 'user-abc'
const OTHER = 'user-xyz'

async function main() {
  // ── What makes an acceptable PIN ──────────────────────────
  eq(checkPin('').message, '', 'nothing typed yet says nothing')
  ok(!checkPin('12').ok, 'two digits is too short')
  ok(checkPin('12').message.includes('2 to go'), 'and counts down rather than restating the rule')
  ok(!checkPin('12a4').ok, 'letters are refused')
  ok(checkPin('4821').ok, `${PIN_MIN} digits is enough`)
  ok(checkPin('48217395').ok, 'and a longer one is fine')
  ok(!checkPin('482173958').ok, 'but not beyond the maximum')

  // Refused, not warned about: on a four-digit secret the obvious ones are a
  // real share of what anybody tries first.
  ok(!checkPin('1111').ok, 'all one digit is refused outright')
  ok(!checkPin('1234').ok, 'and so is counting up')
  ok(!checkPin('4321').ok, 'or counting down')
  ok(checkPin('1243').ok, 'something that merely contains a run is fine')

  ok(!checkPin('4821', '4822').ok, 'a mistyped confirmation is caught')
  eq(checkPin('4821', '4822').message, 'The two do not match.', 'and says so plainly')
  eq(checkPin('4821', '').message, '', 'but says nothing until something is typed in it')
  ok(checkPin('4821', '4821').ok, 'two that match are accepted')

  // ── The digits are never stored ───────────────────────────
  const rec = await makePin('4821')
  ok(!JSON.stringify(rec).includes('4821'), 'the PIN itself appears nowhere in the record')
  ok(rec.hash.length === 64, 'what is stored is a 256-bit hash')
  ok(rec.salt.length > 0, 'with a salt')

  const again = await makePin('4821')
  ok(again.salt !== rec.salt, 'every PIN gets its own salt')
  ok(again.hash !== rec.hash, 'so the same PIN does not store the same hash twice')
  eq(await hashPin('4821', rec.salt, rec.iterations), rec.hash, 'hashing is repeatable given the salt')

  ok(await verifyPin('4821', rec), 'the right PIN verifies')
  ok(!await verifyPin('4822', rec), 'a wrong one does not')
  ok(!await verifyPin('', rec), 'nor does an empty one')
  ok(!await verifyPin('4821', null), 'and there is nothing to verify against when none is set')

  // ── Locking and unlocking ─────────────────────────────────
  clearPin(USER)
  ok(!shouldLock(USER), 'with no PIN set the app is not locked')
  savePin(USER, rec)
  ok(shouldLock(USER), 'once one is set, a fresh visit is locked')
  markUnlocked(USER)
  ok(isUnlocked(USER) && !shouldLock(USER), 'and unlocking it opens the app')
  lockNow(USER)
  ok(shouldLock(USER), 'locking again puts the screen back')

  // A PIN belongs to the device and the account, not to the account alone.
  ok(!shouldLock(OTHER), 'another account on the same device is not locked by this one')
  eq(loadPin(OTHER), null, 'and cannot see its PIN')

  // ── Wrong tries ───────────────────────────────────────────
  savePin(USER, { ...rec, failed: 0 })
  lockNow(USER)

  const bad1 = await tryPin(USER, '0000')
  ok(!bad1.ok, 'a wrong PIN is refused')
  if (!bad1.ok) {
    eq(bad1.left, MAX_ATTEMPTS - 1, 'and says how many tries are left')
    ok(!bad1.cleared, 'without throwing the PIN away on the first mistake')
    ok(bad1.message.includes(String(MAX_ATTEMPTS - 1)), 'in words, not just a number in the object')
  }
  ok(shouldLock(USER), 'a wrong try does not open the app')
  eq(attemptsLeft(loadPin(USER)), MAX_ATTEMPTS - 1, 'the count survives a reload')

  // A right PIN forgives what came before it — a cold morning is not an
  // attack, and carrying the count forever would lock out the owner.
  ok((await tryPin(USER, '4821')).ok, 'the right PIN is accepted')
  eq(attemptsLeft(loadPin(USER)), MAX_ATTEMPTS, 'and clears the failed count')
  ok(isUnlocked(USER), 'and opens the app')

  // ── Giving up ─────────────────────────────────────────────
  // There is no server to slow anybody down, so the answer to repeated wrong
  // tries is to stop being a PIN rather than to wait.
  lockNow(USER)
  savePin(USER, { ...rec, failed: 0 })
  let last: any
  for (let i = 0; i < MAX_ATTEMPTS; i++) last = await tryPin(USER, '0000')
  ok(!last.ok && last.cleared, `the PIN is removed after ${MAX_ATTEMPTS} wrong tries`)
  ok(last.message.toLowerCase().includes('password'), 'and the message says what to do instead')
  eq(loadPin(USER), null, 'nothing is left in storage to keep guessing at')
  ok(!shouldLock(USER), 'so the app no longer shows a PIN screen')
  ok(!(await tryPin(USER, '4821')).ok, 'and the old PIN no longer works')

  // ── A browser that refuses storage ────────────────────────
  // A private window throws on every access. None of this may take the app
  // down with it — the worst acceptable outcome is no PIN.
  const realLocal = (globalThis as any).localStorage
  const thrower = new Proxy({}, { get() { return () => { throw new Error('denied') } } })
  ;(globalThis as any).localStorage = thrower
  eq(loadPin(USER), null, 'a browser that refuses storage reads as no PIN')
  savePin(USER, rec)
  ok(true, 'and saving one fails quietly rather than throwing')
  clearPin(USER)
  ok(!shouldLock(USER), 'the app opens normally instead of locking nobody out of it')
  ;(globalThis as any).localStorage = realLocal

  // Junk in storage is not a PIN.
  localStorage.setItem(`np_pin:${USER}`, 'not json')
  eq(loadPin(USER), null, 'unparseable storage reads as no PIN')
  localStorage.setItem(`np_pin:${USER}`, JSON.stringify({ hash: 'x' }))
  eq(loadPin(USER), null, 'and so does a record with no salt')

  eq(loadPin(''), null, 'no user id means no PIN')
  ok(!shouldLock(''), 'and nothing to lock')

  console.log(fail ? `\n${fail} FAILED` : '\nall passed')
  process.exit(fail ? 1 : 0)
}

main()
