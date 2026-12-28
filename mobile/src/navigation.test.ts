import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CommonActions, StackActions, StackRouter, type StackNavigationState, type ParamListBase } from 'expo-router/build/react-navigation/routers'
import { aboveToday, addToPlanSteps, exerciseBack, headerNavigation, navigationSection, planEditorExit, peerTab, planEditorOnStack, savedWorkoutTabNavigation, screenAnimation, sectionsStayOver, tabNavigation, tabsStayOver, tabSteps, trainSection, trainSectionNavigation, uncover, type NavigationTab } from './navigation'

test('child routes retain their navigation section and unknown routes do not invent one', () => {
  for (const path of ['/dashboard', '/templates', '/templates/new', '/templates/abc/edit', '/exercises', '/exercises/global/squat', '/exercises/user/squat']) assert.equal(navigationSection(path), 'Train')
  for (const path of ['/history', '/workout/abc', '/workout-edit/abc']) assert.equal(navigationSection(path), 'History')
  assert.equal(navigationSection('/progress'), 'Progress')
  assert.equal(navigationSection('/coach'), 'Coach')
  for (const path of ['/', '/profile']) assert.equal(navigationSection(path), undefined)
})
test('tabs swap each other and Train pops back, so Back never replays the tab history', () => {
  assert.deepEqual(tabNavigation('/dashboard', 'History'), { kind: 'navigate', href: '/history' })
  assert.deepEqual(tabNavigation('/history', 'Progress'), { kind: 'replace', href: '/progress' })
  assert.deepEqual(tabNavigation('/coach', 'History'), { kind: 'replace', href: '/history' })
  assert.deepEqual(tabNavigation('/progress', 'Train'), { kind: 'dismissTo', href: '/dashboard' })
  assert.deepEqual(tabNavigation('/', 'Train'), { kind: 'replace', href: '/dashboard' })
  assert.deepEqual(tabSteps(['dashboard', 'profile'], 'Coach'), [
    { kind: 'dismissTo', href: '/dashboard' }, { kind: 'navigate', href: '/coach' },
  ])
  assert.deepEqual(tabNavigation('/templates', 'Coach'), { kind: 'navigate', href: '/coach' })
  assert.deepEqual(tabSteps(['dashboard', 'templates'], 'Coach'), [{ kind: 'navigate', href: '/coach' }])
  for (const [name, tab] of [['dashboard', 'Train'], ['history', 'History'], ['progress', 'Progress'], ['coach', 'Coach']] as const) {
    assert.deepEqual(tabSteps([name], tab), [])
  }
  assert.deepEqual(tabSteps(['dashboard', 'templates'], 'Train'), [{ kind: 'dismissTo', href: '/dashboard' }])
  assert.deepEqual(tabSteps(['dashboard', 'workout/[workoutId]'], 'History'), [{ kind: 'navigate', href: '/history' }])
})
test('from the screen after Finish a tab goes through Train, so Back never returns to the result', () => {
  assert.deepEqual(savedWorkoutTabNavigation('Train'), [{ kind: 'dismissTo', href: '/dashboard' }])
  assert.deepEqual(savedWorkoutTabNavigation('History'), [{ kind: 'dismissTo', href: '/dashboard' }, { kind: 'navigate', href: '/history' }])
})
test('a tab, the header streak or Profile leave a plan editor through Train, so no editor stays under them', () => {
  const train = { kind: 'dismissTo', href: '/dashboard' }
  for (const [path, name] of [['/templates/abc/edit', 'templates/[id]/edit'], ['/templates/new', 'templates/new']] as const) {
    const stack = ['dashboard', 'templates', name]
    assert.deepEqual(tabSteps(stack, 'Progress'), [train, { kind: 'navigate', href: '/progress' }])
    assert.deepEqual(tabSteps(stack, 'Coach'), [train, { kind: 'navigate', href: '/coach' }])
    assert.deepEqual(tabSteps(stack, 'Train'), [train])
    assert.deepEqual(headerNavigation(path, 'progress'), [train, { kind: 'navigate', href: '/progress' }])
    assert.deepEqual(headerNavigation(path, 'profile'), [train, { kind: 'navigate', href: '/profile' }])
  }
  assert.deepEqual(headerNavigation('/templates', 'progress'), [{ kind: 'navigate', href: '/progress' }])
  assert.deepEqual(headerNavigation('/exercises/global/squat', 'profile'), [{ kind: 'navigate', href: '/profile' }])
})
test('Plans and Exercises open over Today, so Back from them returns to Today', () => {
  assert.deepEqual(trainSectionNavigation('/dashboard', 'Plans', ['dashboard']), [{ kind: 'navigate', href: '/templates' }])
  assert.deepEqual(trainSectionNavigation('/templates', 'Exercises', ['dashboard', 'templates']), [{ kind: 'navigate', href: '/exercises' }])
  // A cold link has no Today under it.
  assert.deepEqual(trainSectionNavigation('/templates', 'Exercises', ['templates']), [{ kind: 'dismissTo', href: '/dashboard' }, { kind: 'navigate', href: '/exercises' }])
  assert.deepEqual(trainSectionNavigation('/exercises', 'Plans', ['exercises/index']), [{ kind: 'dismissTo', href: '/dashboard' }, { kind: 'navigate', href: '/templates' }])
  assert.deepEqual(trainSectionNavigation('/exercises', 'Today', ['dashboard', 'exercises/index']), [{ kind: 'dismissTo', href: '/dashboard' }])
  assert.deepEqual(trainSectionNavigation('/', 'Today', ['index']), [{ kind: 'replace', href: '/dashboard' }])
})
test('the exercise page goes back where it came from, or to the library from a cold link', () => {
  assert.deepEqual(exerciseBack(true), { kind: 'back' })
  assert.deepEqual(exerciseBack(false), { kind: 'replace', href: '/exercises' })
})
test('Add to plan sees an editor left under a linked exercise page', () => {
  assert.equal(planEditorOnStack(['dashboard', 'templates', 'templates/[id]/edit', 'exercises/[source]/[id]']), true)
  assert.equal(planEditorOnStack(['dashboard', 'templates/new', 'exercises/[source]/[id]']), true)
  assert.equal(planEditorOnStack(['dashboard', 'progress', 'exercises/[source]/[id]']), false)
  // Back from the new editor returns to the exercise, not to Today.
  assert.deepEqual(addToPlanSteps(['dashboard', 'templates', 'templates/[id]/edit', 'exercises/[source]/[id]'], '/exercises/global/squat'),
    [{ kind: 'dismissTo', href: '/dashboard' }, { kind: 'navigate', href: '/exercises/global/squat' }])
  assert.deepEqual(addToPlanSteps(['dashboard', 'exercises', 'exercises/[source]/[id]'], '/exercises/global/squat'), [])
})

test('leaving a plan editor keeps one Plans on the stack, so Back from Plans goes on to where it was opened', () => {
  type State = StackNavigationState<ParamListBase>
  const router = StackRouter({})
  const options = { routeNames: ['dashboard', 'templates', 'templates/new', 'templates/[id]/edit', 'exercises/[source]/[id]'], routeParamList: {}, routeGetIdList: {} }
  const routes = (state: State) => state.routes.map(({ name, params }) => (params as { saved?: string } | undefined)?.saved ? `${name} saved` : name)
  const leave = (names: string[], action: 'saved' | 'leave' | 'back', returnTo?: 'dashboard') => {
    const open = router.getRehydratedState({ routes: names.map((name) => ({ name })) }, options)
    const step = planEditorExit(action, returnTo, names.length > 1)
    const [name, query] = step.kind === 'back' ? [] : step.href.slice(1).split('?')
    const params = query ? Object.fromEntries(new URLSearchParams(query)) : undefined
    const dispatch = step.kind === 'back' ? CommonActions.goBack() : step.kind === 'dismissTo' ? StackActions.popTo(name!, params) : StackActions.replace(name!, params)
    const left = router.getStateForAction(open, dispatch, options) as State
    const back = router.getStateForAction(left, CommonActions.goBack(), options) as State | null
    return [routes(left), back && routes(back)]
  }
  for (const editor of ['templates/[id]/edit', 'templates/new']) {
    assert.deepEqual(leave(['dashboard', 'templates', editor], 'saved'), [['dashboard', 'templates saved'], ['dashboard']])
    assert.deepEqual(leave(['dashboard', 'templates', editor], 'leave'), [['dashboard', 'templates'], ['dashboard']])
  }
  assert.deepEqual(leave(['templates/new'], 'back', 'dashboard'), [['dashboard'], null])
  assert.deepEqual(leave(['templates/[id]/edit'], 'back'), [['templates'], null])
  const exercise = 'exercises/[source]/[id]'
  assert.deepEqual(leave(['dashboard', exercise, 'templates/[id]/edit'], 'back'), [['dashboard', exercise], ['dashboard']])
  assert.deepEqual(leave(['dashboard', exercise, 'templates/[id]/edit'], 'saved'), [['dashboard', exercise, 'templates saved'], ['dashboard', exercise]])
  assert.deepEqual(leave(['templates/[id]/edit'], 'leave'), [['templates'], null])
  assert.deepEqual(leave(['dashboard', 'templates/new'], 'saved', 'dashboard'), [['dashboard'], null])
  assert.deepEqual(leave(['templates/new'], 'saved', 'dashboard'), [['dashboard'], null])
})

test('peer tabs, active session, and post-Finish result switch cleanly without sliding or cross-fading, while detail routes keep transitions unless reduced motion is on', () => {
  for (const name of ['index', 'dashboard', 'history', 'progress', 'coach', 'templates', 'exercises/index']) {
    assert.equal(screenAnimation(name, false), 'none')
    assert.equal(screenAnimation(name, true), 'none')
  }
  assert.equal(screenAnimation('workout/[workoutId]', false, { saved: '1' }), 'none')
  assert.equal(screenAnimation('workout/[workoutId]', true, { saved: '1' }), 'none')
  assert.equal(screenAnimation('workout/[workoutId]', false, { from: 'history' }), 'default')
  for (const detail of ['workout/[workoutId]', 'exercises/[source]/[id]', 'profile', 'templates/new', 'templates/[id]/edit']) {
    assert.equal(screenAnimation(detail, false), 'default')
    assert.equal(screenAnimation(detail, true), 'none')
  }
})

test('a tab replaces the one before it, so Back returns to where the first was opened', () => {
  type State = StackNavigationState<ParamListBase>
  const router = StackRouter({})
  const options = { routeNames: ['index', 'dashboard', 'history', 'progress', 'coach', 'templates', 'exercises/index', 'profile'], routeParamList: {}, routeGetIdList: {} }
  const names = (state: State) => state.routes.map(({ name }) => name)
  const open = (stack: string[], ...tabs: NavigationTab[]) => {
    let state = router.getRehydratedState({ routes: stack.map((name) => ({ name })) }, options) as State
    for (const tab of tabs) for (const { kind, href } of tabSteps(names(state), tab)) {
      const name = href.slice(1)
      state = router.getStateForAction(state, kind === 'dismissTo' ? StackActions.popTo(name) : kind === 'replace' ? StackActions.replace(name) : CommonActions.navigate(name), options) as State
    }
    return names(state)
  }
  assert.deepEqual(open(['dashboard'], 'History', 'Progress', 'History'), ['dashboard', 'history'])
  assert.deepEqual(open(['dashboard'], 'History', 'Progress', 'Train'), ['dashboard'])
  for (const parent of ['exercises/index', 'templates']) assert.deepEqual(open(['dashboard', parent], 'History', 'Coach'), ['dashboard', parent, 'coach'])
  assert.deepEqual(open(['history'], 'Progress'), ['progress'])
  assert.deepEqual(open(['index', 'history'], 'Progress'), ['index', 'progress'])
  assert.deepEqual(open(['dashboard', 'history', 'profile'], 'Progress'), ['dashboard', 'progress'])
})

test('one tab bar stays over the peer screens and leaves every other screen alone', () => {
  const peers = { dashboard: 'Train', templates: 'Train', 'exercises/index': 'Train', history: 'History', progress: 'Progress', coach: 'Coach' }
  for (const [name, tab] of Object.entries(peers)) {
    assert.equal(peerTab(name), tab)
    // It is there before a tap, while one peer takes the place of another.
    assert.equal(tabsStayOver(true, name, false), true)
    // Back from another screen it waits until that one is gone.
    assert.equal(tabsStayOver(false, name, false), false)
    assert.equal(tabsStayOver(false, name, true), true)
  }
  for (const name of ['index', 'onboarding', 'profile', 'workout/[workoutId]', 'workout-edit/[workoutId]', 'templates/new', 'templates/[id]/edit', 'exercises/[source]/[id]']) {
    assert.equal(peerTab(name), undefined)
    assert.equal(tabsStayOver(true, name, false), false)
    assert.equal(tabsStayOver(false, name, true), false)
  }
})

test("one row of Train's sections stays over their three screens and leaves every other header alone", () => {
  for (const [name, section] of Object.entries({ dashboard: 'Today', templates: 'Plans', 'exercises/index': 'Exercises' })) {
    assert.equal(trainSection(name), section)
    assert.equal(sectionsStayOver(true, name, false), true)
    // Coming from History its header is still in view, whatever the tab bar does.
    assert.equal(sectionsStayOver(false, name, false), false)
    assert.equal(sectionsStayOver(false, name, true), true)
  }
  for (const name of ['history', 'progress', 'coach', 'index', 'profile', 'templates/new', 'templates/[id]/edit', 'exercises/[source]/[id]', 'workout/[workoutId]']) {
    assert.equal(trainSection(name), undefined)
    assert.equal(sectionsStayOver(true, name, true), false)
  }
})

test('a section left for another stays until it is covered, then Back leads straight to Today', () => {
  type State = StackNavigationState<ParamListBase>
  const router = StackRouter({})
  const options = { routeNames: ['dashboard', 'templates', 'exercises/index', 'exercises/[source]/[id]', 'history'], routeParamList: {}, routeGetIdList: {} }
  const act = (state: State, action: Parameters<typeof router.getStateForAction>[1]) => router.getStateForAction(state, action, options) as State
  const names = (state: State) => state.routes.map(({ name }) => name)
  const shown = (state: State, left: Set<string>, key: string) => {
    const routes = uncover(state.routes, left, key)
    return act(state, CommonActions.reset({ ...state, routes, index: routes.length - 1 }))
  }
  const plans = router.getRehydratedState({ routes: ['dashboard', 'exercises/[source]/[id]', 'templates'].map((name) => ({ name })) }, options)
  let left = new Set(aboveToday(plans.routes))
  const library = act(plans, CommonActions.navigate('exercises/index'))
  assert.deepEqual(names(library), ['dashboard', 'exercises/[source]/[id]', 'templates', 'exercises/index'])
  const settled = shown(library, left, library.routes.at(-1)!.key)
  assert.deepEqual(names(settled), ['dashboard', 'exercises/index'])
  assert.equal(settled.routes[1]!.key, library.routes.at(-1)!.key)
  assert.deepEqual(names(act(settled, CommonActions.goBack())), ['dashboard'])

  // Turned back before the library was shown: the library stays under Plans until those are.
  left = new Set(aboveToday(library.routes))
  const back = act(library, CommonActions.navigate('templates'))
  const late = shown(back, left, library.routes.at(-1)!.key)
  assert.deepEqual(names(late), ['dashboard', 'exercises/index', 'templates'])
  assert.deepEqual(names(shown(late, left, late.routes.at(-1)!.key)), ['dashboard', 'templates'])
  // Another tab opened over it meanwhile.
  assert.deepEqual(names(shown(act(library, CommonActions.navigate('history')), new Set(aboveToday(plans.routes)), library.routes.at(-1)!.key)), ['dashboard', 'exercises/index', 'history'])
})

test('three fast taps end on the last one, whichever screen is still shown when they land', () => {
  type State = StackNavigationState<ParamListBase>
  const router = StackRouter({})
  const options = { routeNames: ['dashboard', 'templates', 'exercises/index'], routeParamList: {}, routeGetIdList: {} }
  const route = { '/dashboard': 'dashboard', '/templates': 'templates', '/exercises': 'exercises/index' } as Record<string, string>
  const names = (state: State) => state.routes.map(({ name }) => name)
  const run = (...sections: ('Today' | 'Plans' | 'Exercises')[]) => {
    let state = router.getRehydratedState({ routes: [{ name: 'dashboard' }] }, options)
    for (const section of sections) {
      const path = Object.keys(route).find((href) => route[href] === names(state).at(-1))!
      for (const step of trainSectionNavigation(path, section, names(state))) {
        const name = route[step.href]!
        state = router.getStateForAction(state, step.kind === 'dismissTo' ? StackActions.popTo(name) : CommonActions.navigate(name), options) as State
      }
    }
    return names(state)
  }
  assert.deepEqual(run('Plans', 'Exercises', 'Today'), ['dashboard'])
  // Today tapped again on Today, which is still shown while Plans render.
  assert.deepEqual(run('Plans', 'Today'), ['dashboard'])
  assert.deepEqual(run('Plans', 'Plans'), ['dashboard', 'templates'])
  // Plans tapped again on Plans, which are still shown while the library renders.
  assert.equal(run('Plans', 'Exercises', 'Plans').at(-1), 'templates')
})
