const LANDING_PLAN_KEY = 'ironlog:landing-plan'
const claimedKey = (uid: string) => `${LANDING_PLAN_KEY}:${uid}`

// Only the tab that started registration can hand the guest's plan to an account.
export function saveLandingPlan(text: string) {
  try { sessionStorage.setItem(LANDING_PLAN_KEY, text) } catch { /* storage blocked */ }
}

export function readLandingPlan(uid?: string): string | null {
  try {
    if (!uid) return sessionStorage.getItem(LANDING_PLAN_KEY)
    const key = claimedKey(uid)
    return sessionStorage.getItem(key) ?? localStorage.getItem(key)
  } catch { return null }
}

export function claimLandingPlan(uid: string, text: string) {
  if (text !== readLandingPlan()) return
  const key = claimedKey(uid)
  try {
    sessionStorage.removeItem(LANDING_PLAN_KEY)
    sessionStorage.removeItem(key)
    try { localStorage.setItem(key, text) }
    catch { sessionStorage.setItem(key, text) }
  } catch { /* storage blocked */ }
}

export function clearGuestLandingPlan() {
  try { sessionStorage.removeItem(LANDING_PLAN_KEY) } catch { /* storage blocked */ }
}

export function clearLandingPlan(uid: string) {
  const key = claimedKey(uid)
  try { sessionStorage.removeItem(key) } catch { /* storage blocked */ }
  try { localStorage.removeItem(key) } catch { /* storage blocked */ }
}
