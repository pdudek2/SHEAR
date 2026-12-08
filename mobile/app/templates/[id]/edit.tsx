import { useMemo } from 'react'
import { Stack, useLocalSearchParams } from 'expo-router'
import PlanEditorScreen from '../../../src/PlanEditorScreen'
import type { PlanAddition } from '../../../src/planEditor'
export default function EditPlan() {
  const { id, addId, addSource, addName, addDay } = useLocalSearchParams<{ id: string; addId?: string; addSource?: string; addName?: string; addDay?: string }>()
  const addition = useMemo((): PlanAddition | undefined => addId && addName && addDay && (addSource === 'global' || addSource === 'user')
    ? { exerciseId: addId, name: addName, source: addSource, dayId: addDay } : undefined, [addId, addSource, addName, addDay])
  return <><Stack.Screen options={{ gestureEnabled: false }} /><PlanEditorScreen targetId={id ?? null} addition={addition} /></>
}
