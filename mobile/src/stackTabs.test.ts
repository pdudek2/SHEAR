import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { afterEach, beforeEach, test } from 'node:test'
import type { ComponentProps, EffectCallback, ReactNode } from 'react'
import { stubModules } from './__tests__/stubModules'

// The real bars over a stack that is only its state. Drawing and native modules are stubbed; every view is a node that
// carries its props, so a tap can begin on one screen and end on another as it does natively.
const load = createRequire(import.meta.url)
const page = globalThis as unknown as Record<string, unknown>
const { window } = new (createRequire(new URL('../../package.json', import.meta.url))('jsdom').JSDOM)('<main></main>')
page.window = window
page.document = window.document
const React = load('react') as typeof import('react')
const Focus = React.createContext(false)
type State = { index: number; routes: { key: string; name: string }[] }
type Node = { view: Record<string, unknown>; textContent: string; parentElement: Node | null; isConnected: boolean; querySelectorAll: (selector: string) => Iterable<Node> }
const app: { user: { uid: string } | null; width: number; steps: [string, string][]; path: string; state: State; lines: { value: number }[]; stopped?: boolean } = { user: { uid: 'a' }, width: 400, steps: [], path: '/dashboard', state: { index: 0, routes: [] }, lines: [] }
const View = ({ children, ...view }: { children?: ReactNode }) => React.createElement('div', { ref: (node) => { if (node) Object.assign(node, { view }) } }, children)
const shared = <T,>(value: T) => ({ value })
const step = (kind: string) => (href: string) => app.steps.push([kind, href])
const router = { navigate: step('navigate'), replace: step('replace'), dismissTo: step('dismissTo') }
stubModules(/^(react-native|react-native-(reanimated|svg|safe-area-context)|expo-router|expo-router\/build\/global-state\/routingQueue)$|\/(ActiveWorkoutReturnBar|icons|useReduceMotion|glide|runtime)$/, {
  View, Pressable: View, Text: View, default: Object.assign(() => null, { View }), __esModule: true, Svg: View, Path: () => null,
  BrandMark: () => null, StyleSheet: { create: (styles: object) => styles, hairlineWidth: 1 }, BackHandler: { addEventListener: () => ({ remove() {} }) },
  useWindowDimensions: () => ({ width: app.width }), useSafeAreaInsets: () => ({ top: 24, bottom: 16 }),
  makeMutable: (value: number) => { const line = shared(value); app.lines.push(line); return line }, useSharedValue: (value: unknown) => React.useState(() => shared(value))[0], useAnimatedStyle: () => ({}),
  cancelAnimation: () => { app.stopped = true }, glide: (to: number) => to, useReduceMotion: () => false,
  useReturnBar: () => ({ visible: false }), useAuthRuntime: () => ({ user: app.user }),
  useRouter: () => router, usePathname: () => app.path, useNavigationContainerRef: () => null,
  useNavigation: () => ({ getState: () => app.state }), routingQueue: { run() {} },
  useFocusEffect: (run: EffectCallback) => { const focused = React.use(Focus); React.useEffect(() => focused ? run() : undefined, [run, focused]) },
})
const { createRoot } = load('react-dom/client')
page.IS_REACT_ACT_ENVIRONMENT = true
// `act` returns something to await only for async work.
const flush = (run: () => void) => { void React.act(() => { run() }) }
const { StackTabs } = load('./BottomNavigation') as typeof import('./BottomNavigation')
const { default: HistoryHeader } = load('./HistoryHeader') as { default: (props: { section?: string }) => ReactNode }
const { publishStreak } = load('./streak') as typeof import('./streak')

const SECTIONS: Record<string, string> = { dashboard: 'Today', templates: 'Plans', 'exercises/index': 'Exercises' }
let root: { render: (node: ReactNode) => void; unmount: () => void }
let ends: Record<string, ((event: { data: { closing: boolean } }) => void) | undefined>
const show = (...names: string[]) => {
  app.state = { index: names.length - 1, routes: names.map((name) => ({ key: name, name })) }
  const descriptors = Object.fromEntries(names.map((name) => [name, { navigation: { addListener: (_: string, run: typeof ends[string]) => { ends[name] = run; return () => { ends[name] = undefined } } } }]))
  flush(() => root.render(React.createElement(StackTabs, { state: app.state, navigation: { getState: () => app.state }, descriptors } as unknown as ComponentProps<typeof StackTabs>,
    names.map((name, at) => React.createElement(Focus, { key: name, value: at === names.length - 1 }, React.createElement('section', null, React.createElement(HistoryHeader, { section: SECTIONS[name] })))))))
}
const shown = (closing = false) => flush(() => ends[app.state.routes.at(-1)!.key]!({ data: { closing } }))
const open = (...names: string[]) => { show(...names); shown() }
const nodes = () => [...(window.document.querySelector('main') as Node).querySelectorAll('div')]
const onScreen = (node: Node | null): boolean => !!node && ((node as unknown as { tagName: string }).tagName === 'SECTION' || onScreen(node.parentElement))
const tabs = (where: 'screen' | 'over') => nodes().filter((node) => node.view.accessibilityRole === 'tab' && Object.values(SECTIONS).includes(node.textContent) && onScreen(node) === (where === 'screen'))
const over = (name: string) => tabs('over').find((node) => node.textContent === name)!
const touch = (node: Node, name: 'onPressIn' | 'onPressOut' | 'onPress') => flush(() => (node.view[name] as () => void)())
const lit = () => tabs('over').filter((node) => (([...node.querySelectorAll('div')][0]!.view.style as unknown[])[1])).map((node) => node.textContent)
const exposed = (node: Node | null): boolean => !node || (node.view?.importantForAccessibility !== 'no-hide-descendants' && exposed(node.parentElement))

beforeEach(() => {
  Object.assign(app, { user: { uid: 'a' }, width: 400, steps: [], path: '/dashboard', stopped: false })
  ends = {}
  root = createRoot(window.document.querySelector('main'))
})
afterEach(() => { flush(() => publishStreak('a', 0)); flush(() => root.unmount()) })

test('Today is taken by the same tab from before the library opens until after it', () => {
  open('dashboard', 'templates')
  const today = over('Today')
  touch(over('Exercises'), 'onPressIn')
  touch(over('Exercises'), 'onPress')
  assert.deepEqual(lit(), ['Exercises'])
  touch(today, 'onPressIn')
  show('dashboard', 'templates', 'exercises/index')
  assert.ok(over('Today') === today)
  assert.deepEqual(lit(), ['Today'])
  shown()
  show('dashboard', 'exercises/index')
  assert.equal(today.isConnected, true)
  touch(today, 'onPress')
  touch(today, 'onPressOut')
  assert.deepEqual(app.steps, [['navigate', '/exercises'], ['dismissTo', '/dashboard']])
  assert.equal(app.stopped, true)
  show('dashboard')
  assert.ok(over('Today') === today)
  assert.deepEqual(lit(), ['Today'])
  // A section reached without a tap on it, as with Back.
  show('dashboard', 'templates')
  assert.deepEqual(lit(), ['Plans'])
})

test('the row waits for its screens and is gone at once from any other', () => {
  show('dashboard')
  assert.equal(tabs('over').length, 0)
  shown(true)
  assert.equal(tabs('over').length, 0)
  shown()
  assert.equal(tabs('over').length, 3)
  for (const other of ['history', 'profile', 'templates/new', 'exercises/[source]/[id]', 'index']) {
    show('dashboard', other)
    assert.equal(tabs('over').length, 0, other)
    shown()
    assert.equal(tabs('over').length, 0, other)
    // Its header is still in view when the way back begins.
    show('dashboard')
    assert.equal(tabs('over').length, 0, other)
    shown()
    assert.equal(tabs('over').length, 3, other)
  }
  app.user = null
  show('dashboard')
  assert.equal(tabs('over').length, 0)
})

test("a screen reader keeps the screen's own tabs and the row covers nothing beside them", () => {
  open('dashboard')
  assert.deepEqual(tabs('screen').map((node) => [exposed(node), node.view.accessible, node.view.focusable]), Array(3).fill([true, true, true]))
  assert.deepEqual(tabs('over').map((node) => [exposed(node), node.view.accessible, node.view.focusable]), Array(3).fill([false, false, false]))
  app.width = 600
  flush(() => publishStreak('a', 4))
  show('dashboard')
  // Everything above a tab lets a touch through, and what stands beside the tabs takes none.
  for (let node = over('Today').parentElement; node?.view; node = node.parentElement) assert.equal(node.view.pointerEvents, 'box-none')
  const beside = nodes().filter((node) => !onScreen(node) && node.view.pointerEvents === 'none')
  assert.deepEqual(beside.map((node) => node.textContent).filter(Boolean), ['4'])
  assert.equal(nodes().filter((node) => !onScreen(node) && ['Profile', 'Open Train'].includes(String(node.view.accessibilityLabel))).length, 0)
})

test("only a screen moves the line, once its own tabs are laid out", () => {
  const line = app.lines[0]!
  const lay = (nodes: Node[]) => nodes.forEach((node, at) => flush(() => (node.view.onLayout as (event: unknown) => void)({ nativeEvent: { layout: { x: at * 60, width: 50 } } })))
  open('dashboard')
  lay(tabs('screen').slice(0, 3))
  lay(tabs('over'))
  assert.equal(line.value, 25)
  show('dashboard', 'templates')
  lay(tabs('over'))
  assert.equal(line.value, 25)
  lay(tabs('screen').slice(3))
  assert.equal(line.value, 85)
})

test("a key's focus shows on the screen's own tabs, and the row over them still takes the touch", () => {
  const seen = () => { for (let node = over('Today').parentElement; node?.view; node = node.parentElement) if ([node.view.style].flat(3).some((style) => (style as { opacity?: number } | undefined)?.opacity === 0)) return false; return true }
  const key = (node: Node, name: 'onFocus' | 'onBlur') => flush(() => (node.view[name] as (() => void) | undefined)?.())
  open('dashboard')
  const today = over('Today')
  const [first, second] = tabs('screen')
  key(first!, 'onFocus')
  assert.equal(seen(), false)
  key(first!, 'onBlur')
  key(second!, 'onFocus')
  assert.equal(seen(), false)
  assert.ok(over('Today') === today)
  assert.ok(over('Plans').view.onPress)
  key(second!, 'onBlur')
  assert.equal(seen(), true)

  // Opened with a key: the tab left behind loses its focus only once its screen is hidden, or never when that is removed.
  key(second!, 'onFocus')
  show('dashboard', 'templates')
  assert.equal(seen(), true)
  key(second!, 'onBlur')
  key(tabs('screen')[3]!, 'onFocus')
  assert.equal(seen(), false)
  show('dashboard')
  assert.equal(seen(), true)
  assert.ok(over('Today') === today)
})
