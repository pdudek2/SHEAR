import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CommonActions, StackActions, StackRouter, type StackNavigationState, type ParamListBase } from 'expo-router/build/react-navigation/routers'
import { addToPlanSteps, exerciseBack, headerNavigation, navigationSection, planEditorExit, planEditorOnStack, savedWorkoutTabNavigation, screenAnimation, tabNavigation, tabSteps, trainSectionNavigation } from './navigation'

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
  assert.deepEqual(tabSteps('/profile', 'Coach'), [
    { kind: 'dismissTo', href: '/dashboard' }, { kind: 'navigate', href: '/coach' },
  ])
  assert.deepEqual(tabNavigation('/templates', 'Coach'), { kind: 'navigate', href: '/coach' })
  assert.deepEqual(tabSteps('/templates', 'Coach'), [{ kind: 'navigate', href: '/coach' }])
  for (const [path, tab] of [['/dashboard', 'Train'], ['/history', 'History'], ['/progress', 'Progress'], ['/coach', 'Coach']] as const) {
    assert.deepEqual(tabSteps(path, tab), [])
  }
  assert.deepEqual(tabSteps('/templates', 'Train'), [{ kind: 'dismissTo', href: '/dashboard' }])
  assert.deepEqual(tabSteps('/workout/abc', 'History'), [{ kind: 'navigate', href: '/history' }])
})
test('from the screen after Finish a tab goes through Train, so Back never returns to the result', () => {
  assert.deepEqual(savedWorkoutTabNavigation('Train'), [{ kind: 'dismissTo', href: '/dashboard' }])
  assert.deepEqual(savedWorkoutTabNavigation('History'), [{ kind: 'dismissTo', href: '/dashboard' }, { kind: 'navigate', href: '/history' }])
})
test('a tab, the header streak or Profile leave a plan editor through Train, so no editor stays under them', () => {
  const train = { kind: 'dismissTo', href: '/dashboard' }
  for (const path of ['/templates/abc/edit', '/templates/new']) {
    assert.deepEqual(tabSteps(path, 'Progress'), [train, { kind: 'navigate', href: '/progress' }])
    assert.deepEqual(tabSteps(path, 'Coach'), [train, { kind: 'navigate', href: '/coach' }])
    assert.deepEqual(tabSteps(path, 'Train'), [train])
    assert.deepEqual(headerNavigation(path, 'progress'), [train, { kind: 'navigate', href: '/progress' }])
    assert.deepEqual(headerNavigation(path, 'profile'), [train, { kind: 'navigate', href: '/profile' }])
  }
  assert.deepEqual(headerNavigation('/templates', 'progress'), [{ kind: 'navigate', href: '/progress' }])
  assert.deepEqual(headerNavigation('/exercises/global/squat', 'profile'), [{ kind: 'navigate', href: '/profile' }])
})
test('Plans and Exercises open over Today, so Back from them returns to Today', () => {
  assert.deepEqual(trainSectionNavigation('/dashboard', 'Plans'), [{ kind: 'navigate', href: '/templates' }])
  assert.deepEqual(trainSectionNavigation('/dashboard', 'Exercises'), [{ kind: 'navigate', href: '/exercises' }])
  assert.deepEqual(trainSectionNavigation('/templates', 'Exercises'), [{ kind: 'dismissTo', href: '/dashboard' }, { kind: 'navigate', href: '/exercises' }])
  assert.deepEqual(trainSectionNavigation('/exercises', 'Plans'), [{ kind: 'dismissTo', href: '/dashboard' }, { kind: 'navigate', href: '/templates' }])
  assert.deepEqual(trainSectionNavigation('/exercises', 'Today'), [{ kind: 'dismissTo', href: '/dashboard' }])
  assert.deepEqual(trainSectionNavigation('/', 'Today'), [{ kind: 'replace', href: '/dashboard' }])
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

test('tab switching and Back keep tabs flat over Today and never stack repeated tabs', () => {
  type State = StackNavigationState<ParamListBase>
  const router = StackRouter({})
  const options = { routeNames: ['dashboard', 'history', 'progress', 'coach', 'templates', 'exercises/index'], routeParamList: {}, routeGetIdList: {} }
  const routeName = (href: string) => href === '/exercises' ? 'exercises/index' : href.slice(1)
  const apply = (state: State, steps: ReturnType<typeof tabSteps>) => steps.reduce<State>((current, step) => {
    const name = routeName(step.href)
    const action = step.kind === 'dismissTo' ? StackActions.popTo(name) : step.kind === 'replace' ? StackActions.replace(name) : CommonActions.navigate(name)
    return (router.getStateForAction(current, action, options) as State | null) ?? current
  }, state)
  let stack = router.getRehydratedState({ routes: [{ name: 'dashboard' }] }, options) as State
  stack = apply(stack, tabSteps('/dashboard', 'History'))
  stack = apply(stack, tabSteps('/history', 'History'))
  stack = apply(stack, tabSteps('/history', 'Progress'))
  stack = apply(stack, tabSteps('/progress', 'Coach'))
  assert.deepEqual(stack.routes.map((r) => r.name), ['dashboard', 'coach'])
  const afterBack = router.getStateForAction(stack, CommonActions.goBack(), options) as State
  assert.deepEqual(afterBack.routes.map((r) => r.name), ['dashboard'])
  assert.equal(router.getStateForAction(afterBack, CommonActions.goBack(), options), null)
})
