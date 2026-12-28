import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import type { StackNavigationState, ParamListBase } from 'expo-router/build/react-navigation/routers'
import { stubModules } from './__tests__/stubModules'
import { aboveToday, backCount, savedWorkoutTabNavigation, tabSteps, trainSectionNavigation, uncover, type NavigationStep, type NavigationTab } from './navigation'

// expo-router's own queue, link parsing and stack; only the native modules they load are empty.
stubModules(/^(react-native|expo|expo-(linking|constants|modules-core|splash-screen))($|\/)/, {
  Platform: { OS: 'android', select: (o: Record<string, unknown>) => o.android ?? o.default }, requireOptionalNativeModule: () => null,
})
const load = createRequire(import.meta.url)
const build = (path: string) => load(`expo-router/build/${path}`)
const { CommonActions, StackActions, StackRouter } = build('react-navigation/routers') as typeof import('expo-router/build/react-navigation/routers')
const { router } = build('global-state/router') as typeof import('expo-router/build/global-state/router')
const { routingQueue } = build('global-state/routingQueue') as typeof import('expo-router/build/global-state/routingQueue')
const { storeRef } = build('global-state/store') as typeof import('expo-router/build/global-state/store')
const { getRoutes } = build('getRoutes') as typeof import('expo-router/build/getRoutes')
const { getReactNavigationConfig } = build('getReactNavigationConfig') as typeof import('expo-router/build/getReactNavigationConfig')
const { getStateFromPath } = build('fork/getStateFromPath') as typeof import('expo-router/build/fork/getStateFromPath')
const { tapStack } = load('./tapStack') as typeof import('./tapStack')

const files = readdirSync(new URL('../app', import.meta.url), { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.tsx')).map((file) => `./${file}`)
const tree = getRoutes(Object.assign(() => ({ default: () => null }), { keys: () => files, resolve: (id: string) => id, id: '' }) as never, { skipGenerated: true, ignoreEntryPoints: true } as never)!
const config = getReactNavigationConfig(tree, true)

type State = StackNavigationState<ParamListBase>
type Section = 'Today' | 'Plans' | 'Exercises'

// Everything here happens before React renders, as when JS was busy: nothing but the tap itself runs the queue.
function busy(...stack: string[]) {
  const stackRouter = StackRouter({})
  const options = { routeNames: tree.children.map(({ route }) => route), routeParamList: {}, routeGetIdList: {} }
  let state = stackRouter.getRehydratedState({ routes: stack.map((name) => ({ name })) }, options) as State
  const actions: { type: string; source?: string }[] = []
  const act = (action: Parameters<typeof stackRouter.getStateForAction>[1]) => {
    actions.push(action)
    const next = stackRouter.getStateForAction(state, action, options) as State | null
    assert.ok(next, `${action.type} is handled`)
    state = next
  }
  const container = { current: { dispatch: act, getRootState: () => state, isReady: () => true } } as never
  storeRef.current = { navigationRef: { ...(container as { current: object }).current, current: (container as { current: object }).current }, linking: { config, getStateFromPath } } as never
  routingQueue.queue = []
  const left = new Set<string>()
  const go = (steps: NavigationStep[]) => { for (const { kind, href } of steps) router[kind](href) }
  const app = {
    tab: (tab: NavigationTab) => {
      go(tabSteps(tapStack(container, { getState: () => state }).map(({ name }) => name), tab))
      return app
    },
    saved: (tab: NavigationTab) => {
      tapStack(container, { getState: () => state })
      go(savedWorkoutTabNavigation(tab))
      return app
    },
    section: (section: Section) => {
      const routes = tapStack(container, { getState: () => state })
      const steps = trainSectionNavigation('/dashboard', section, routes.map(({ name }) => name))
      if (!steps.length) return app
      left.clear()
      if (section !== 'Today') for (const key of aboveToday(routes)) left.add(key)
      go(steps)
      return app
    },
    press: (href: string) => { router.push(href as never); return app },
    render: () => { routingQueue.run(container); return app },
    names: () => state.routes.map(({ name }) => name),
    back: () => state.routes.slice(0, -backCount(state.routes, left)).map(({ name }) => name),
    shown: () => uncover(state.routes, left, state.routes.at(-1)!.key).map(({ name }) => name),
    actions,
    params: () => state.routes.at(-1)!.params,
  }
  return app
}

test('taps that reach JS together each start from where the one before leads', () => {
  const last = (app: ReturnType<typeof busy>) => app.render().names().at(-1)
  assert.equal(last(busy('dashboard').tab('History').tab('Train')), 'dashboard')
  assert.equal(last(busy('dashboard').tab('History').tab('Progress').tab('Train')), 'dashboard')
  assert.equal(last(busy('dashboard', 'history').tab('Train').tab('History')), 'history')
  assert.equal(last(busy('dashboard').section('Plans').section('Today')), 'dashboard')
  assert.equal(last(busy('dashboard').section('Plans').section('Exercises').section('Plans')), 'templates')
  assert.equal(last(busy('dashboard').tab('History').section('Plans')), 'templates')

  // The first tap has been handled, the other two arrive together.
  assert.equal(last(busy('dashboard').tab('History').render().tab('Progress').tab('History')), 'history')

  for (const parent of [[], ['exercises/index'], ['templates']]) {
    const app = busy('dashboard', ...parent).tab('History').tab('Progress').tab('History').render()
    assert.deepEqual(app.names(), ['dashboard', ...parent, 'history'])
  }
  const sections = busy('dashboard').section('Plans').section('Exercises').render()
  assert.deepEqual([sections.back(), sections.shown()], [['dashboard'], ['dashboard', 'exercises/index']])

  // The same tab twice opens it once.
  assert.deepEqual(busy('dashboard').tab('Coach').tab('Coach').render().names(), ['dashboard', 'coach'])
})

test('a tab tapped right after another press still wins, and leaves a plan editor through Train', () => {
  assert.deepEqual(busy('dashboard').press('/exercises/global/squat').tab('History').render().names(), ['dashboard', 'exercises/[source]/[id]', 'history'])
  assert.deepEqual(busy('dashboard', 'templates').press('/templates/new').tab('History').render().names(), ['dashboard', 'history'])
})

test('taps together keep the rules of a stack without Today and of the screen after Finish', () => {
  assert.deepEqual(busy('index').tab('Train').tab('History').render().names(), ['dashboard', 'history'])
  assert.deepEqual(busy('history').tab('Progress').tab('History').render().names(), ['history'])
  assert.deepEqual(busy('exercises/index').section('Plans').section('Exercises').render().shown(), ['dashboard', 'exercises/index'])
  const saved = busy('dashboard', 'workout/[workoutId]').saved('History').saved('Progress').render()
  assert.deepEqual(saved.names(), ['dashboard', 'progress'])
})

test('expo-router turns the steps into the plain stack actions the other navigation tests use', () => {
  const plain = { dismissTo: StackActions.popTo, replace: StackActions.replace, navigate: CommonActions.navigate }
  const names = { '/dashboard': 'dashboard', '/history': 'history', '/progress': 'progress', '/coach': 'coach', '/templates': 'templates', '/exercises': 'exercises/index' }
  for (const [href, name] of Object.entries(names)) for (const kind of ['dismissTo', 'replace', 'navigate'] as const) {
    const app = busy('dashboard', 'profile')
    router[kind](href as never)
    app.render()
    const [action] = app.actions as { type: string; source?: string; payload: { name: string } }[]
    assert.deepEqual([action!.type, action!.payload.name, action!.source], [plain[kind](name).type, name, undefined])
    assert.deepEqual(app.params(), {})
  }
})
