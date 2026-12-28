export function navigationSection(path: string): 'Train' | 'History' | 'Progress' | 'Coach' | undefined {
  if (path === '/dashboard' || path.startsWith('/templates') || path === '/exercises' || path.startsWith('/exercises/')) return 'Train'
  if (path === '/history' || path.startsWith('/workout/') || path.startsWith('/workout-edit/')) return 'History'
  if (path === '/progress') return 'Progress'
  if (path === '/coach') return 'Coach'
}

const TAB_ROUTES = { Train: '/dashboard', History: '/history', Progress: '/progress', Coach: '/coach' } as const
export type NavigationTab = keyof typeof TAB_ROUTES
export type NavigationStep = { kind: 'dismissTo' | 'replace' | 'navigate'; href: string }

// Tabs switch instead of stacking, so Android Back from any tab returns to Train and then leaves the app.
export function tabNavigation(path: string, tab: NavigationTab): NavigationStep {
  const href = TAB_ROUTES[tab]
  // `/` can be the stack root after a cold start, where dismissTo has nothing to return to.
  if (tab === 'Train') return { kind: path === '/' ? 'replace' : 'dismissTo', href }
  if (path === TAB_ROUTES.History || path === TAB_ROUTES.Progress || path === TAB_ROUTES.Coach) return { kind: 'replace', href }
  return { kind: 'navigate', href }
}

// The screen after Finish belongs to Train: a tab first goes back to Train, so Back from it never returns to the result.
export function savedWorkoutTabNavigation(tab: NavigationTab): NavigationStep[] {
  const train = { kind: 'dismissTo' as const, href: TAB_ROUTES.Train }
  return tab === 'Train' ? [train] : [train, tabNavigation(TAB_ROUTES.Train, tab)]
}

const routePath = (name = 'index') => name === 'index' ? '/' : `/${name.replace(/\/index$/, '')}`
const planEditor = (path: string) => path === '/templates/new' || /^\/templates\/[^/]+\/edit$/.test(path)

// A plan editor is only ever the top of the stack: leaving it for another tab, Progress or Profile goes through Train,
// so no screen that can open a plan (Add to plan, Coach's plans) ever sits above an editor.
// The stack says where we are: the path is only as new as the last render.
export function tabSteps(routeNames: string[], tab: NavigationTab): NavigationStep[] {
  const path = routePath(routeNames.at(-1))
  if (path === TAB_ROUTES[tab]) return []
  if (path === '/profile' || planEditor(path)) return savedWorkoutTabNavigation(tab)
  return [tabNavigation(path, tab)]
}

// The screens the tabs switch between, with the tab each one lights.
const PEERS = new Map<string, NavigationTab>([['dashboard', 'Train'], ['templates', 'Train'], ['exercises/index', 'Train'], ['history', 'History'], ['progress', 'Progress'], ['coach', 'Coach']])
export const peerTab = (routeName: string) => PEERS.get(routeName)
// Whether the bar over the stack is there: from the first peer screen `shown`, for as long as only peers follow.
export const tabsStayOver = (over: boolean, routeName: string, shown: boolean) => PEERS.has(routeName) && (over || shown)

const INSTANT_SCREENS = new Set(['index', 'dashboard', 'history', 'progress', 'coach', 'templates', 'exercises/index'])

// Peer tabs, the active session, and the post-Finish result switch cleanly without sliding chrome or overlapping text;
// archive and drill-in screens keep the platform transition unless reduced motion is on.
export function screenAnimation(routeName: string, reduced: boolean | null, params?: Record<string, unknown>): 'none' | 'default' {
  if (reduced || INSTANT_SCREENS.has(routeName) || (routeName === 'workout/[workoutId]' && params?.saved === '1')) return 'none'
  return 'default'
}
export function headerNavigation(path: string, action: 'progress' | 'profile'): NavigationStep[] {
  const step = { kind: 'navigate' as const, href: action === 'progress' ? '/progress' : '/profile' }
  return planEditor(path) ? [{ kind: 'dismissTo', href: TAB_ROUTES.Train }, step] : [step]
}

export type TrainSection = 'Today' | 'Plans' | 'Exercises'
const SECTION_ROUTES = { Today: 'dashboard', Plans: 'templates', Exercises: 'exercises/index' }
const SECTIONS = new Map(Object.entries(SECTION_ROUTES).map(([section, name]) => [name, section as TrainSection]))
export const trainSection = (routeName: string) => SECTIONS.get(routeName)
// The same for the row of sections. The tab bar can already be there while the header in view is still another tab's.
export const sectionsStayOver = (over: boolean, routeName: string, shown: boolean) => SECTIONS.has(routeName) && (over || shown)

// Plans and Exercises open over Today, so Back from either returns to Today, even from under an exercise page.
// With Today in the stack the new section opens over the old one, and `uncover` takes the old one out when it is hidden:
// react-native-screens can show a bare background for a screen removed while it is still visible.
// A tap can land on a screen already left, still shown while the next one renders, so only the stack says where it is.
export function trainSectionNavigation(path: string, section: TrainSection, routeNames: string[]): NavigationStep[] {
  if (routeNames.at(-1) === SECTION_ROUTES[section]) return []
  const train = tabNavigation(path, 'Train')
  if (section === 'Today') return [train]
  const step = { kind: 'navigate' as const, href: section === 'Plans' ? '/templates' : '/exercises' }
  return routeNames.includes('dashboard') ? [step] : [train, step]
}

type StackRoute = { key: string; name: string }
export const aboveToday = (routes: readonly StackRoute[]) => routes.slice(routes.findLastIndex(({ name }) => name === 'dashboard') + 1).map(({ key }) => key)
// `shown` is on the screen now, so what was left under it can go; one opened over it since is not there yet.
export function uncover<R extends StackRoute>(routes: readonly R[], left: ReadonlySet<string>, shown: string): R[] {
  const at = routes.findIndex(({ key }) => key === shown)
  return routes.filter(({ key }, index) => index >= at || !left.has(key))
}

// How many screens Back closes: the top one and those left right under it.
export const backCount = (routes: readonly StackRoute[], left: ReadonlySet<string>) => routes.length - 1 - routes.findLastIndex(({ key }, index) => index < routes.length - 1 && !left.has(key))

// A cold link to an exercise has nothing under it; Back then goes to the library, not out of the app.
export function exerciseBack(canGoBack: boolean): { kind: 'back' } | NavigationStep {
  return canGoBack ? { kind: 'back' } : { kind: 'replace', href: '/exercises' }
}

// An external link can open an exercise over an editor; Add to plan then closes that editor through Train and opens the
// exercise again before the new editor, so Back from the editor returns to the exercise as it does without a link.
export const planEditorOnStack = (routeNames: string[]) => routeNames.some((name) => name === 'templates/new' || name === 'templates/[id]/edit')
export function addToPlanSteps(routeNames: string[], exerciseHref: string): NavigationStep[] {
  return planEditorOnStack(routeNames) ? [{ kind: 'dismissTo', href: TAB_ROUTES.Train }, { kind: 'navigate', href: exerciseHref }] : []
}

// Hardware Back returns to the opener. A cold link has no opener, so use the same destination as the header.
export function planEditorExit(action: 'saved' | 'leave' | 'back', returnTo: 'dashboard' | undefined, canGoBack: boolean): { kind: 'back' } | NavigationStep {
  if (canGoBack && (action === 'back' || returnTo === 'dashboard')) return { kind: 'back' }
  if (returnTo === 'dashboard') return { kind: 'replace', href: TAB_ROUTES.Train }
  return { kind: 'dismissTo', href: action === 'saved' ? '/templates?saved=1' : '/templates' }
}
