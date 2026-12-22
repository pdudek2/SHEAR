import { useCallback } from 'react'
import { planListTarget, newerActivePlan, rejectedByRules } from '../../src/shared/activePlan'
import { selectDay } from '../../src/shared/planOverview'
import { publishActivePlan, useLocalActivePlan, withdrawActivePlan } from './activePlanStore'
import { readHomeProfile, readRecentWorkouts, saveActivePlan } from './firebase'
import { useSessionRead } from './useSessionRead'
import type { WorkoutTemplate } from './workoutLaunch'

export function usePlanTarget(uid: string, plans: WorkoutTemplate[]) {
  const local = useLocalActivePlan()
  const home = useSessionRead(uid, useCallback(() => readHomeProfile(uid), [uid]))
  const history = useSessionRead(uid, useCallback(() => readRecentWorkouts(uid, 50), [uid]))
  const rows = history.state.status === 'ready' && !history.state.fromCache ? history.state.data : null
  const data = home.state.status === 'ready' ? home.state.data : null
  const active = newerActivePlan(data?.activePlan, local.uid === uid ? local.plan : null)
  const target = planListTarget(plans, data && rows, active)
  function choose(plan: WorkoutTemplate, index: number) {
    const next = selectDay(plan, index, active)
    publishActivePlan(uid, next)
    void saveActivePlan(uid, next).catch(error => {
      if (rejectedByRules(error)) withdrawActivePlan(uid, next)
    })
  }
  const loading = home.state.status === 'loading' || history.state.status === 'loading'
  const cached = (home.state.status === 'ready' && home.state.fromCache) || (history.state.status === 'ready' && history.state.fromCache)
  const failed = home.state.status === 'error' || history.state.status === 'error'
  return { target, history: rows, loading, failed, cached, retry: () => { home.retry(); history.retry() }, choose, units: data?.units ?? 'kg' }
}
