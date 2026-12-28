import { useCallback } from 'react'
import { BackHandler } from 'react-native'
import { useFocusEffect, useNavigation } from 'expo-router'
import type { NativeStackNavigationProp } from 'expo-router/build/react-navigation/native-stack'
import type { ParamListBase } from 'expo-router/build/react-navigation/routers'
import { backCount, uncover } from './navigation'
import { whenLifted } from './touch'

type StackNavigation = Pick<NativeStackNavigationProp<ParamListBase>, 'getState' | 'reset'>

// Train's screens left for another section, still in the stack until it covers them.
export const left = new Set<string>()

// For the root stack: whatever screen is shown, those left under it go.
export function dropLeft(navigation: StackNavigation, shown: string) {
  whenLifted(() => {
    const state = navigation.getState()
    const routes = uncover(state.routes, left, shown)
    if (routes.length < state.routes.length) navigation.reset({ ...state, routes, index: routes.length - 1 })
  })
}

// Back pressed before that goes where it will go after.
export function useBackPastLeft() {
  const navigation = useNavigation<NativeStackNavigationProp<ParamListBase>>()
  useFocusEffect(useCallback(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      const count = backCount(navigation.getState().routes, left)
      if (count < 2) return false
      navigation.pop(count)
      return true
    })
    return () => subscription.remove()
  }, [navigation]))
  return navigation
}
