import { useSyncExternalStore } from 'react'
import type { ActivePlan } from '../../src/shared/activePlan'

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

export function publishActivePlan(uid: string, plan: ActivePlan | null, unseenPlan = false) {
  publish({ uid, plan, epoch: current.epoch + (unseenPlan ? 1 : 0) })
}

// A refused save drops only the plan it tried; a choice made meanwhile stays. Plans are read again after it.
export function withdrawActivePlan(uid: string, plan: ActivePlan | null) {
  publish({ ...current, plan: current.uid === uid && current.plan === plan ? null : current.plan, epoch: current.epoch + 1 })
}

export function useLocalActivePlan(): LocalActivePlan {
  return useSyncExternalStore(subscribe, () => current)
}
