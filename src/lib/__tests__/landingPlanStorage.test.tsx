import { afterEach, expect, it, vi } from 'vitest'
import { initAuthListener, loginUser, registerUser } from '../auth'
import { clearLandingPlan, readLandingPlan, saveLandingPlan } from '../landingPlanStorage'

const authenticate = vi.hoisted(() => vi.fn())
let notify: (user: { uid: string } | null) => void
vi.mock('../firebaseAuth', () => ({ auth: {} }))
vi.mock('firebase/auth', () => ({
  createUserWithEmailAndPassword: authenticate,
  signInWithEmailAndPassword: authenticate,
  onAuthStateChanged: (_auth: unknown, handler: typeof notify) => { notify = handler; return () => {} },
}))

afterEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
  sessionStorage.clear()
})

it.each([{ enter: registerUser }, { enter: loginUser }])('binds a pasted plan on successful $enter.name before the account reaches Train', async ({ enter }) => {
  saveLandingPlan('Squat 4x5')
  authenticate.mockRejectedValueOnce(new Error('offline'))
  await expect(enter('a@example.test', 'demo')).rejects.toThrow('offline')
  expect(readLandingPlan()).toBe('Squat 4x5')
  authenticate.mockResolvedValueOnce({ user: { uid: 'a' } })
  await enter('a@example.test', 'demo')
  expect(readLandingPlan()).toBeNull()
  expect(readLandingPlan('b')).toBeNull()
  expect(readLandingPlan('a')).toBe('Squat 4x5')
  sessionStorage.clear()
  expect(readLandingPlan('a')).toBe('Squat 4x5')
  clearLandingPlan('a')
  expect(readLandingPlan('a')).toBeNull()
})

it('a late sign-in does not claim another plan pasted while it was pending', async () => {
  saveLandingPlan('First')
  authenticate.mockResolvedValueOnce({ user: { uid: 'a' } })
  const pending = loginUser('a@example.test', 'demo')
  saveLandingPlan('Second')
  await pending
  expect(readLandingPlan('a')).toBeNull()
  expect(readLandingPlan()).toBe('Second')
})

it('a guest handoff cannot outlive an account that signed in from another tab', async () => {
  const stop = initAuthListener()
  notify(null)
  saveLandingPlan('First')
  notify({ uid: 'a' })
  expect(readLandingPlan('a')).toBeNull()
  notify(null)
  expect(readLandingPlan()).toBeNull()
  authenticate.mockResolvedValueOnce({ user: { uid: 'b' } })
  await loginUser('b@example.test', 'demo')
  expect(readLandingPlan('b')).toBeNull()
  stop()
})

it('does not present a legacy unowned plan or carry it into a new account', async () => {
  localStorage.setItem('ironlog:landing-plan', 'Private A')
  expect(readLandingPlan()).toBeNull()
  authenticate.mockResolvedValueOnce({ user: { uid: 'b' } })
  await loginUser('b@example.test', 'demo')
  expect(readLandingPlan('b')).toBeNull()
})

it('can keep a claimed plan in its own tab when the device storage is full', async () => {
  saveLandingPlan('Private A')
  const write = Storage.prototype.setItem
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
    if (this === localStorage) throw new DOMException('Full', 'QuotaExceededError')
    write.call(this, key, value)
  })
  authenticate.mockResolvedValueOnce({ user: { uid: 'a' } })
  await registerUser('a@example.test', 'demo')
  expect(readLandingPlan()).toBeNull()
  expect(readLandingPlan('b')).toBeNull()
  expect(readLandingPlan('a')).toBe('Private A')
  clearLandingPlan('a')
  expect(readLandingPlan('a')).toBeNull()
})
