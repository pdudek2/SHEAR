const LANDING_PLAN_KEY = 'ironlog:landing-plan'
const claimedKey = (uid: string) => `${LANDING_PLAN_KEY}:${uid}`

// A guest's plan has no owner until the first account takes it over with claimLandingPlan.
export function saveLandingPlan(text: string) {
  try { window.localStorage.setItem(LANDING_PLAN_KEY, text) } catch { /* storage blocked: the account starts empty */ }
}

export function readLandingPlan(uid?: string): string | null {
  try {
    return window.localStorage.getItem(LANDING_PLAN_KEY) ?? (uid ? window.localStorage.getItem(claimedKey(uid)) : null)
  } catch { return null }
}

export function claimLandingPlan(uid: string) {
  try {
    const text = window.localStorage.getItem(LANDING_PLAN_KEY)
    if (text === null) return
    window.localStorage.setItem(claimedKey(uid), text)
    window.localStorage.removeItem(LANDING_PLAN_KEY)
  } catch { /* storage blocked: nothing was kept either */ }
}

export function clearLandingPlan(uid: string) {
  try { window.localStorage.removeItem(claimedKey(uid)) } catch { /* nothing to clear */ }
}
