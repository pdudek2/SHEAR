import { useCallback } from 'react'
import { activePlanDay, newerActivePlan, rejectedByRules } from '../../src/shared/activePlan'
import { selectDay } from '../../src/shared/planOverview'
import { publishActivePlan, useLocalActivePlan, withdrawActivePlan } from './activePlanStore'
import { readHome, saveActivePlan } from './firebase'
import { useSessionRead } from './useSessionRead'
import type { WorkoutTemplate } from './workoutLaunch'

export function usePlanTarget(uid: string, plans: WorkoutTemplate[]) {
  const local = useLocalActivePlan()
  const home = useSessionRead(uid, useCallback(() => readHome(uid), [uid]))
  const data = home.state.status === 'ready' ? home.state.data : null
  const active = newerActivePlan(data?.profile.activePlan, local.uid === uid ? local.plan : null)
  const target = activePlanDay(plans, data?.workouts ?? [], active, data?.profile.createdAt ?? 0).target
  function choose(plan: WorkoutTemplate, index: number) {
    const next = selectDay(plan, index, active)
    publishActivePlan(uid, next)
    void saveActivePlan(uid, next).catch(error => {
      if (rejectedByRules(error)) withdrawActivePlan(uid, next)
    })
  }
  return { target, choose, units: data?.profile.units ?? 'kg' }
}
