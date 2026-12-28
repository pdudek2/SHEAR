import { routingQueue } from 'expo-router/build/global-state/routingQueue'

type Container = Parameters<typeof routingQueue.run>[0]
type Stack = { getState: () => { routes: readonly { key: string; name: string }[] } }

// `router.*` waits for the next render, but taps made while JS was busy arrive together, before it.
// So what was asked for earlier runs first, in its order, and the tap decides from where that leads.
export function tapStack(container: Container, navigation: Stack) {
  routingQueue.run(container)
  return navigation.getState().routes
}
