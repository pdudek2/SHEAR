import type { ReadState } from './scopedRead'
import { parseActivePlan, type ActivePlan } from '../../src/shared/activePlan'

export interface HomeProfile {
  displayName: string
  weeklyGoal: number
  units: 'kg' | 'lbs'
  activePlan: ActivePlan | null
  createdAt: number
}

export function canShowHomeSummary(state: ReadState<{ workouts: unknown[] }>): boolean {
  return state.status === 'ready' && (!state.fromCache || state.data.workouts.length > 0)
}

export function parseHomeProfile(uid: string, value: unknown): HomeProfile {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid profile')
  const profile = value as Record<string, unknown>
  if ((profile.userId !== undefined && profile.userId !== uid)
    || typeof profile.displayName !== 'string' || !profile.displayName.trim()
    || !Number.isInteger(profile.weeklyGoal) || (profile.weeklyGoal as number) < 1
    || (profile.units !== 'kg' && profile.units !== 'lbs')) throw new Error('Invalid profile')
  return { displayName: profile.displayName.trim(), weeklyGoal: profile.weeklyGoal as number, units: profile.units, activePlan: parseActivePlan(profile.activePlan), createdAt: Number.isSafeInteger(profile.createdAt) ? profile.createdAt as number : 0 }
}
