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

const planEditor = (path: string) => path === '/templates/new' || /^\/templates\/[^/]+\/edit$/.test(path)

// A plan editor is only ever the top of the stack: leaving it for another tab, Progress or Profile goes through Train,
// so no screen that can open a plan (Add to plan, Coach's plans) ever sits above an editor.
export function tabSteps(path: string, tab: NavigationTab): NavigationStep[] {
  if (path === TAB_ROUTES[tab]) return []
  return path === '/profile' || planEditor(path) ? savedWorkoutTabNavigation(tab) : [tabNavigation(path, tab)]
}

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

// Plans and Exercises open over Today, so Back from either returns to Today, even from under an exercise page.
export function trainSectionNavigation(path: string, section: 'Today' | 'Plans' | 'Exercises'): NavigationStep[] {
  const train = tabNavigation(path, 'Train')
  if (section === 'Today') return [train]
  const step = { kind: 'navigate' as const, href: section === 'Plans' ? '/templates' : '/exercises' }
  return path === TAB_ROUTES.Train ? [step] : [train, step]
}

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
