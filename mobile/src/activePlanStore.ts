import { useSyncExternalStore } from 'react'
import { createdActivePlan, rejectedByRules, type ActivePlan } from '../../src/shared/activePlan'

// The active plan this device chose or made and is still saving, shared by Train and the plan save, so a new plan is
// on Train before its write lands. `epoch` moves when plans read earlier may lack the plan it names.
type LocalActivePlan = { uid: string; plan: ActivePlan | null; epoch: number }

let current: LocalActivePlan = { uid: '', plan: null, epoch: 0 }
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
const publish = (next: LocalActivePlan) => { current = next; listeners.forEach((listener) => listener()) }

export function localActivePlan(uid: string): ActivePlan | null {
  return current.uid === uid ? current.plan : null
}

export function activePlanEpoch(): number {
  return current.epoch
}

// Set by the root layout whenever the signed-in account changes, so a choice not saved in one session never shows in a
// later one, and a late callback of another account changes nothing.
export function resetActivePlan(uid: string) {
  publish({ uid, plan: null, epoch: current.epoch })
}

export function publishActivePlan(uid: string, plan: ActivePlan | null, unseenPlan = false) {
  if (uid !== current.uid) return
  publish({ uid, plan, epoch: current.epoch + (unseenPlan ? 1 : 0) })
}

// A refused save drops only the plan it tried; a choice made meanwhile stays. Plans are read again after it.
export function withdrawActivePlan(uid: string, plan: ActivePlan | null) {
  if (uid !== current.uid) return
  publish({ ...current, plan: current.plan === plan ? null : current.plan, epoch: current.epoch + 1 })
}

// A new plan shows on Train at once and is saved behind it. A refusal means a stamp from a clock running ahead: once
// more past the stored one, unless the user chose something else meanwhile. A plan that is not saved does not stay shown.
export async function activateCreatedPlan(uid: string, templateId: string, io: {
  save: (plan: ActivePlan) => Promise<void>
  readStored: () => Promise<ActivePlan | null>
  now: () => number
}) {
  const plan = createdActivePlan(templateId, io.now(), localActivePlan(uid))
  publishActivePlan(uid, plan, true)
  try {
    await io.save(plan)
    return
  } catch (error) {
    if (!rejectedByRules(error)) throw error
  }
  let stored: ActivePlan | null
  try {
    stored = await io.readStored()
  } catch (error) {
    withdrawActivePlan(uid, plan)
    throw error
  }
  if (localActivePlan(uid) !== plan) return
  const retry = createdActivePlan(templateId, io.now(), stored)
  publishActivePlan(uid, retry)
  try {
    await io.save(retry)
  } catch (error) {
    if (rejectedByRules(error)) withdrawActivePlan(uid, retry)
    throw error
  }
}

export function useLocalActivePlan(): LocalActivePlan {
  return useSyncExternalStore(subscribe, () => current)
}
