import { describe, expect, it } from 'vitest'
import { EventEmitter } from 'node:events'
import { isBlockingConsole, isBlockingRequestFailure } from './browserDiagnostics'
import { createBrowserDiagnosticsController } from './browserDiagnosticsController'
import {
  isExpectedWorkoutLifecycleAckLossDiagnostic,
  isExpectedWorkoutLifecycleProjectionDiagnostic,
  isExpectedWorkoutLifecycleTombstoneDiagnostic,
} from './workoutLifecycleDiagnostics'
import { isExpectedFirestoreOfflineDiagnostic } from './offlineDiagnostics'
import type { BrowserContext, ConsoleMessage, Page, Request } from '@playwright/test'

describe('browser diagnostics classification', () => {
  it('blocks application console errors but ignores Vite and extension-origin noise', () => {
    expect(isBlockingConsole('error', '[DashboardPage] load failed')).toBe(true)
    expect(isBlockingConsole('warning', 'layout warning')).toBe(false)
    expect(isBlockingConsole('error', '[vite] reconnecting')).toBe(false)
    expect(isBlockingConsole('error', 'chrome-extension://example failed')).toBe(false)
    expect(isBlockingConsole('error', 'moz-extension://example failed')).toBe(false)
    expect(isBlockingConsole('error', '[DashboardPage] extension lookup failed')).toBe(true)
  })

  it('ignores only the emulator 400 responses to a closing listen channel', () => {
    const refused = 'Failed to load resource: the server responded with a status of 400 (Bad Request)'
    const firstRead = 'http://127.0.0.1:8080/google.firestore.v1.Firestore/Listen/channel?VER=8&database=x&RID=rpc&SID=s&AID=0&CI=0&TYPE=xmlhttp&t=1'
    const close = 'http://127.0.0.1:8080/google.firestore.v1.Firestore/Listen/channel?VER=8&database=x&SID=s&RID=29958&TYPE=terminate&zx=z'

    expect(isBlockingConsole('error', refused, firstRead)).toBe(false)
    expect(isBlockingConsole('error', refused.replace('400 (Bad Request)', '403 (Forbidden)'), firstRead)).toBe(true)
    expect(isBlockingConsole('error', refused, firstRead.replace('AID=0', 'AID=3'))).toBe(true)
    expect(isBlockingConsole('error', refused, firstRead.replace('RID=rpc', 'RID=100'))).toBe(true)
    expect(isBlockingConsole('error', refused, firstRead.replace('/Listen/', '/Write/'))).toBe(true)
    expect(isBlockingConsole('error', refused, close)).toBe(false)
    expect(isBlockingConsole('error', refused.replace('400 (Bad Request)', '403 (Forbidden)'), close)).toBe(true)
    for (const [part, other] of [
      ['TYPE=terminate', 'TYPE=terminateLater'], ['TYPE=terminate', 'TYPE=xmlhttp'],
      ['RID=29958', 'RID=rpc'], ['RID=29958', 'RID=29958x'], ['SID=s', 'SID='],
      ['/Listen/', '/Write/'], ['http://127.0.0.1:8080', 'https://firestore.googleapis.com'],
    ]) expect(isBlockingConsole('error', refused, close.replace(part, other)), other).toBe(true)
    expect(isBlockingConsole('error', refused, 'http://127.0.0.1:8080/v1/projects/x/documents:commit')).toBe(true)
    expect(isBlockingConsole('error', refused)).toBe(true)
  })

  it('blocks failed requests except cancelled document navigation', () => {
    expect(isBlockingRequestFailure('fetch', 'net::ERR_FAILED')).toBe(true)
    expect(isBlockingRequestFailure('document', 'net::ERR_ABORTED')).toBe(false)
    expect(isBlockingRequestFailure('script', 'net::ERR_ABORTED')).toBe(true)
  })

  it('ignores aborted emulator listen channels, and aborted write channels only in a navigation or teardown window', () => {
    const writeChannelUrl = 'http://127.0.0.1:8080/google.firestore.v1.Firestore/Write/channel?VER=8'
    const listenChannelUrl = 'http://127.0.0.1:8080/google.firestore.v1.Firestore/Listen/channel?VER=8'

    expect(isBlockingRequestFailure('xhr', 'net::ERR_ABORTED', writeChannelUrl)).toBe(true)
    expect(isBlockingRequestFailure('xhr', 'net::ERR_ABORTED', writeChannelUrl, false)).toBe(true)
    expect(isBlockingRequestFailure('xhr', 'net::ERR_ABORTED', writeChannelUrl, true)).toBe(false)
    expect(isBlockingRequestFailure('xhr', 'net::ERR_ABORTED', listenChannelUrl)).toBe(false)
    expect(isBlockingRequestFailure('xhr', 'net::ERR_FAILED', listenChannelUrl)).toBe(true)
    expect(isBlockingRequestFailure('xhr', 'net::ERR_ABORTED', listenChannelUrl, true)).toBe(false)
    expect(isBlockingRequestFailure('fetch', 'net::ERR_ABORTED', writeChannelUrl, true)).toBe(false)
    expect(isBlockingRequestFailure('fetch', 'net::ERR_ABORTED', listenChannelUrl, true)).toBe(false)
    expect(isBlockingRequestFailure('xhr', 'net::ERR_FAILED', writeChannelUrl, true)).toBe(true)
    expect(isBlockingRequestFailure('fetch', 'net::ERR_FAILED', writeChannelUrl)).toBe(true)
    expect(isBlockingRequestFailure('xhr', 'net::ERR_ABORTED', 'https://firestore.googleapis.com/channel', true)).toBe(true)
    expect(isBlockingRequestFailure('xhr', 'net::ERR_ABORTED', 'http://127.0.0.1:8080/google.firestore.v1.Firestore/Commit', true)).toBe(true)
    expect(isBlockingRequestFailure('script', 'net::ERR_ABORTED', writeChannelUrl, true)).toBe(true)
  })

  it('ignores the aborted first write back channel at any time, but never a later back channel or the forward channel outside navigation', () => {
    const backChannel = 'http://127.0.0.1:8080/google.firestore.v1.Firestore/Write/channel?VER=8&database=x&RID=rpc&SID=s&AID=0&CI=0&TYPE=xmlhttp&t=1'
    const laterBackChannel = 'http://127.0.0.1:8080/google.firestore.v1.Firestore/Write/channel?VER=8&database=x&RID=rpc&SID=s&AID=3&CI=0&TYPE=xmlhttp&t=1'
    const forwardChannel = 'http://127.0.0.1:8080/google.firestore.v1.Firestore/Write/channel?VER=8&database=x&RID=67033&AID=2&t=1'

    expect(isBlockingRequestFailure('xhr', 'net::ERR_ABORTED', backChannel)).toBe(false)
    expect(isBlockingRequestFailure('xhr', 'net::ERR_ABORTED', backChannel.replace('&AID=0', '').replace('VER=8', 'AID=0&VER=8'))).toBe(false)
    expect(isBlockingRequestFailure('xhr', 'net::ERR_FAILED', backChannel)).toBe(true)
    expect(isBlockingRequestFailure('xhr', 'net::ERR_ABORTED', laterBackChannel)).toBe(true)
    expect(isBlockingRequestFailure('xhr', 'net::ERR_ABORTED', laterBackChannel, true)).toBe(false)
    expect(isBlockingRequestFailure('xhr', 'net::ERR_ABORTED', forwardChannel)).toBe(true)
    expect(isBlockingRequestFailure('xhr', 'net::ERR_ABORTED', forwardChannel, true)).toBe(false)
  })

  it('ignores aborted local Vite source modules only during intentional navigation or teardown', () => {
    const viteModuleUrl = 'http://localhost:5174/src/components/ReadinessWidget.tsx'

    expect(isBlockingRequestFailure('script', 'net::ERR_ABORTED', viteModuleUrl)).toBe(true)
    expect(isBlockingRequestFailure('script', 'net::ERR_ABORTED', viteModuleUrl, false)).toBe(true)
    expect(isBlockingRequestFailure('script', 'net::ERR_ABORTED', viteModuleUrl, true)).toBe(false)
    expect(isBlockingRequestFailure('script', 'net::ERR_FAILED', viteModuleUrl, true)).toBe(true)
    expect(isBlockingRequestFailure('script', 'net::ERR_ABORTED', 'http://localhost:5174/assets/app.js', true)).toBe(true)
    expect(isBlockingRequestFailure('script', 'net::ERR_ABORTED', 'https://example.com/src/app.ts', true)).toBe(true)
    // A pre-bundled dependency of a hover-preloaded page follows the same rule.
    const dependency = 'http://localhost:5174/node_modules/.vite/deps/recharts.js?v=7ef30e99'
    expect(isBlockingRequestFailure('script', 'net::ERR_ABORTED', dependency, true)).toBe(false)
    expect(isBlockingRequestFailure('script', 'net::ERR_ABORTED', dependency, false)).toBe(true)
  })

  it('ignores aborted local hashed production chunks only during intentional navigation or teardown', () => {
    const productionChunkUrl = 'http://127.0.0.1:5174/assets/ActionFeedback-C_Vf7yLp.js'

    expect(isBlockingRequestFailure('script', 'net::ERR_ABORTED', productionChunkUrl)).toBe(true)
    expect(isBlockingRequestFailure('script', 'net::ERR_ABORTED', productionChunkUrl, false)).toBe(true)
    expect(isBlockingRequestFailure('script', 'net::ERR_ABORTED', productionChunkUrl, true)).toBe(false)
    expect(isBlockingRequestFailure('script', 'net::ERR_FAILED', productionChunkUrl, true)).toBe(true)
    expect(isBlockingRequestFailure('script', 'net::ERR_ABORTED', 'http://127.0.0.1:5174/assets/app.js', true)).toBe(true)
    expect(isBlockingRequestFailure('script', 'net::ERR_ABORTED', 'https://example.com/assets/app-abcdefgh.js', true)).toBe(true)
  })

  it('ignores aborted local covers only during intentional navigation or teardown', () => {
    const cover = 'http://localhost:5174/covers/push-start.jpg'

    expect(isBlockingRequestFailure('image', 'net::ERR_ABORTED', cover, true)).toBe(false)
    expect(isBlockingRequestFailure('media', 'net::ERR_ABORTED', 'http://localhost:5174/covers/push.mp4', true)).toBe(false)
    expect(isBlockingRequestFailure('image', 'net::ERR_ABORTED', cover)).toBe(true)
    expect(isBlockingRequestFailure('image', 'net::ERR_FAILED', cover, true)).toBe(true)
    expect(isBlockingRequestFailure('image', 'net::ERR_ABORTED', 'https://example.com/covers/push.jpg', true)).toBe(true)
  })

  it('ignores an aborted local Coach allowance read only during intentional navigation or teardown', () => {
    const read = 'http://localhost:3000/api/ai-models'
    expect(isBlockingRequestFailure('fetch', 'net::ERR_ABORTED', read, true)).toBe(false)
    expect(isBlockingRequestFailure('fetch', 'net::ERR_ABORTED', read)).toBe(true)
    expect(isBlockingRequestFailure('fetch', 'net::ERR_FAILED', read, true)).toBe(true)
    expect(isBlockingRequestFailure('fetch', 'net::ERR_ABORTED', 'http://localhost:3000/api/ai-chat', true)).toBe(true)
  })

  it('ignores only aborted local SHEAR font requests during intentional navigation or teardown', () => {
    const source = 'http://localhost:5174/src/assets/fonts/instrument-sans-latin.woff2'
    const built = 'http://127.0.0.1:5174/assets/instrument-sans-latin-ext-8se0v_35.woff2'
    for (const url of [source, built]) {
      expect(isBlockingRequestFailure('font', 'net::ERR_ABORTED', url)).toBe(true)
      expect(isBlockingRequestFailure('font', 'net::ERR_ABORTED', url, true)).toBe(false)
      expect(isBlockingRequestFailure('font', 'net::ERR_FAILED', url, true)).toBe(true)
      expect(isBlockingRequestFailure('script', 'net::ERR_ABORTED', url, true)).toBe(true)
    }
    expect(isBlockingRequestFailure('font', 'net::ERR_ABORTED', 'https://fonts.gstatic.com/font.woff2', true)).toBe(true)
    expect(isBlockingRequestFailure('font', 'net::ERR_ABORTED', 'http://localhost:5174/assets/other.woff2', true)).toBe(true)
  })
})

describe('browser diagnostics controller', () => {
  it('retains navigation intent for active Firestore channels without masking later requests', () => {
    const context = new EventEmitter() as EventEmitter & { pages(): Page[] }
    const page = new EventEmitter() as EventEmitter & Pick<Page, 'url' | 'mainFrame'>
    const frame = {}
    context.pages = () => [page as unknown as Page]
    page.url = () => 'http://localhost:5174/workout/new'
    page.mainFrame = () => frame as ReturnType<Page['mainFrame']>

    const makeWriteRequest = () => ({
      failure: () => ({ errorText: 'net::ERR_ABORTED' }),
      frame: () => frame,
      isNavigationRequest: () => false,
      method: () => 'GET',
      resourceType: () => 'xhr',
      url: () => 'http://127.0.0.1:8080/google.firestore.v1.Firestore/Write/channel?VER=8',
    } as Request)
    const documentNavigation = {
      failure: () => ({ errorText: 'net::ERR_ABORTED' }),
      frame: () => frame,
      isNavigationRequest: () => true,
      method: () => 'GET',
      resourceType: () => 'document',
      url: () => 'http://localhost:5174/dashboard',
    } as Request

    const controller = createBrowserDiagnosticsController()
    controller.observeContext(context as unknown as BrowserContext)

    const oldWriteRequest = makeWriteRequest()
    page.emit('request', oldWriteRequest)
    page.emit('request', documentNavigation)
    page.emit('requestfinished', documentNavigation)
    page.emit('requestfailed', oldWriteRequest)

    const newWriteRequest = makeWriteRequest()
    page.emit('request', newWriteRequest)
    page.emit('requestfailed', newWriteRequest)

    expect(controller.entries).toEqual([
      {
        kind: 'requestfailed',
        message: 'net::ERR_ABORTED',
        method: 'GET',
        url: 'http://127.0.0.1:8080/google.firestore.v1.Firestore/Write/channel?VER=8',
        blocking: false,
      },
      {
        kind: 'requestfailed',
        message: 'net::ERR_ABORTED',
        method: 'GET',
        url: 'http://127.0.0.1:8080/google.firestore.v1.Firestore/Write/channel?VER=8',
        blocking: true,
      },
    ])
  })

  it('does not apply page A navigation intent to an active page B request', () => {
    const context = new EventEmitter() as EventEmitter & { pages(): Page[] }
    const pageA = new EventEmitter() as EventEmitter & Pick<Page, 'url' | 'mainFrame'>
    const pageB = new EventEmitter() as EventEmitter & Pick<Page, 'url' | 'mainFrame'>
    const frameA = {}
    const frameB = {}
    context.pages = () => [pageA as unknown as Page, pageB as unknown as Page]
    pageA.url = () => 'http://localhost:5174/dashboard'
    pageB.url = () => 'http://localhost:5174/workout/new'
    pageA.mainFrame = () => frameA as ReturnType<Page['mainFrame']>
    pageB.mainFrame = () => frameB as ReturnType<Page['mainFrame']>

    const pageBRequest = {
      failure: () => ({ errorText: 'net::ERR_ABORTED' }),
      frame: () => frameB,
      isNavigationRequest: () => false,
      method: () => 'GET',
      resourceType: () => 'xhr',
      url: () => 'http://127.0.0.1:8080/google.firestore.v1.Firestore/Write/channel?VER=8',
    } as Request
    const pageANavigation = {
      failure: () => ({ errorText: 'net::ERR_ABORTED' }),
      frame: () => frameA,
      isNavigationRequest: () => true,
      method: () => 'GET',
      resourceType: () => 'document',
      url: () => 'http://localhost:5174/workout/new',
    } as Request

    const controller = createBrowserDiagnosticsController()
    controller.observeContext(context as unknown as BrowserContext)

    pageB.emit('request', pageBRequest)
    pageA.emit('request', pageANavigation)
    pageA.emit('requestfinished', pageANavigation)
    pageB.emit('requestfailed', pageBRequest)

    expect(controller.entries).toEqual([{
      kind: 'requestfailed',
      message: 'net::ERR_ABORTED',
      method: 'GET',
      url: 'http://127.0.0.1:8080/google.firestore.v1.Firestore/Write/channel?VER=8',
      blocking: true,
    }])
  })

  it('retains intentional teardown context for a Firestore channel that fails after the scope ends', async () => {
    const context = new EventEmitter() as EventEmitter & { pages(): Page[] }
    const page = new EventEmitter() as EventEmitter & Pick<Page, 'url' | 'mainFrame'>
    const frame = {}
    context.pages = () => [page as unknown as Page]
    page.url = () => 'http://localhost:5174/workout/new'
    page.mainFrame = () => frame as ReturnType<Page['mainFrame']>

    const request = {
      failure: () => ({ errorText: 'net::ERR_ABORTED' }),
      frame: () => frame,
      isNavigationRequest: () => false,
      method: () => 'GET',
      resourceType: () => 'fetch',
      url: () => 'http://127.0.0.1:8080/google.firestore.v1.Firestore/Write/channel?VER=8',
    } as Request
    const unrelatedRequest = {
      ...request,
      url: () => 'http://127.0.0.1:8080/google.firestore.v1.Firestore/Write/channel?VER=8&RID=2',
    } as Request

    const controller = createBrowserDiagnosticsController()
    controller.observeContext(context as unknown as BrowserContext)

    page.emit('request', request)
    await controller.runInIntentionalTeardown(
      context as unknown as BrowserContext,
      async () => undefined,
    )
    page.emit('requestfailed', request)

    page.emit('request', unrelatedRequest)
    page.emit('requestfailed', unrelatedRequest)

    expect(controller.entries).toEqual([
      {
        kind: 'requestfailed',
        message: 'net::ERR_ABORTED',
        method: 'GET',
        url: 'http://127.0.0.1:8080/google.firestore.v1.Firestore/Write/channel?VER=8',
        blocking: false,
      },
      {
        kind: 'requestfailed',
        message: 'net::ERR_ABORTED',
        method: 'GET',
        url: 'http://127.0.0.1:8080/google.firestore.v1.Firestore/Write/channel?VER=8&RID=2',
        blocking: true,
      },
    ])
  })

  it('retains intentional teardown context for a Firestore channel started inside the scope', async () => {
    const context = new EventEmitter() as EventEmitter & { pages(): Page[] }
    const page = new EventEmitter() as EventEmitter & Pick<Page, 'url' | 'mainFrame'>
    const frame = {}
    context.pages = () => [page as unknown as Page]
    page.url = () => 'http://localhost:5174/workout/new'
    page.mainFrame = () => frame as ReturnType<Page['mainFrame']>

    const request = {
      failure: () => ({ errorText: 'net::ERR_ABORTED' }),
      frame: () => frame,
      isNavigationRequest: () => false,
      method: () => 'GET',
      resourceType: () => 'xhr',
      url: () => 'http://127.0.0.1:8080/google.firestore.v1.Firestore/Listen/channel?VER=8',
    } as Request

    const controller = createBrowserDiagnosticsController()
    controller.observeContext(context as unknown as BrowserContext)

    await controller.runInIntentionalTeardown(
      context as unknown as BrowserContext,
      async () => {
        page.emit('request', request)
      },
    )
    page.emit('requestfailed', request)

    expect(controller.entries).toEqual([{
      kind: 'requestfailed',
      message: 'net::ERR_ABORTED',
      method: 'GET',
      url: 'http://127.0.0.1:8080/google.firestore.v1.Firestore/Listen/channel?VER=8',
      blocking: false,
    }])
  })

  it('keeps unobserved request failures blocking even while an intentional scope is open', async () => {
    const context = new EventEmitter() as EventEmitter & { pages(): Page[] }
    const page = new EventEmitter() as EventEmitter & Pick<Page, 'url' | 'mainFrame'>
    const frame = {}
    context.pages = () => [page as unknown as Page]
    page.url = () => 'http://localhost:5174/workout/new'
    page.mainFrame = () => frame as ReturnType<Page['mainFrame']>

    const requests = [
      {
        resourceType: () => 'fetch',
        url: () => 'http://127.0.0.1:8080/google.firestore.v1.Firestore/Write/channel?VER=8',
      },
      {
        resourceType: () => 'script',
        url: () => 'http://localhost:5174/src/pages/WorkoutPage.tsx',
      },
      {
        resourceType: () => 'font',
        url: () => 'http://localhost:5174/src/assets/fonts/instrument-sans-latin.woff2',
      },
    ].map(({ resourceType, url }) => ({
      failure: () => ({ errorText: 'net::ERR_ABORTED' }),
      frame: () => frame,
      isNavigationRequest: () => false,
      method: () => 'GET',
      resourceType,
      url,
    }) as Request)

    const controller = createBrowserDiagnosticsController()
    controller.observeContext(context as unknown as BrowserContext)

    await controller.runInIntentionalTeardown(
      context as unknown as BrowserContext,
      async () => {
        requests.forEach((request) => page.emit('requestfailed', request))
      },
    )

    expect(controller.entries).toHaveLength(3)
    expect(controller.entries.every((entry) => entry.blocking)).toBe(true)
  })

  it('does not apply an auxiliary context teardown scope to the default page', async () => {
    const defaultContext = new EventEmitter() as EventEmitter & { pages(): Page[] }
    const auxiliaryContext = new EventEmitter() as EventEmitter & { pages(): Page[] }
    const defaultPage = new EventEmitter() as EventEmitter & Pick<Page, 'url' | 'mainFrame'>
    const auxiliaryPage = new EventEmitter() as EventEmitter & Pick<Page, 'url' | 'mainFrame'>
    const defaultFrame = {}
    const auxiliaryFrame = {}

    defaultContext.pages = () => [defaultPage as unknown as Page]
    auxiliaryContext.pages = () => [auxiliaryPage as unknown as Page]
    defaultPage.url = () => 'http://localhost:5174/dashboard'
    auxiliaryPage.url = () => 'http://localhost:5174/templates'
    defaultPage.mainFrame = () => defaultFrame as ReturnType<Page['mainFrame']>
    auxiliaryPage.mainFrame = () => auxiliaryFrame as ReturnType<Page['mainFrame']>

    const failedViteRequest = {
      failure: () => ({ errorText: 'net::ERR_ABORTED' }),
      frame: () => defaultFrame,
      isNavigationRequest: () => false,
      method: () => 'GET',
      resourceType: () => 'script',
      url: () => 'http://localhost:5174/src/pages/DashboardPage.tsx',
    } as Request
    const auxiliaryFailedViteRequest = {
      ...failedViteRequest,
      frame: () => auxiliaryFrame,
      url: () => 'http://localhost:5174/src/pages/TemplatesPage.tsx',
    } as Request

    const controller = createBrowserDiagnosticsController()
    controller.observeContext(defaultContext as unknown as BrowserContext)
    controller.observeContext(auxiliaryContext as unknown as BrowserContext)

    await controller.runInIntentionalTeardown(
      auxiliaryContext as unknown as BrowserContext,
      async () => {
        defaultPage.emit('request', failedViteRequest)
        auxiliaryPage.emit('request', auxiliaryFailedViteRequest)
        defaultPage.emit('requestfailed', failedViteRequest)
        auxiliaryPage.emit('requestfailed', auxiliaryFailedViteRequest)
      },
    )

    expect(controller.entries).toEqual([
      {
        kind: 'requestfailed',
        message: 'net::ERR_ABORTED',
        method: 'GET',
        url: 'http://localhost:5174/src/pages/DashboardPage.tsx',
        blocking: true,
      },
      {
        kind: 'requestfailed',
        message: 'net::ERR_ABORTED',
        method: 'GET',
        url: 'http://localhost:5174/src/pages/TemplatesPage.tsx',
        blocking: false,
      },
    ])
  })

  it('observes future context pages and detaches every listener', () => {
    const context = new EventEmitter() as EventEmitter & { pages(): Page[] }
    context.pages = () => []
    const page = new EventEmitter() as EventEmitter & Pick<Page, 'url' | 'mainFrame'>
    page.url = () => 'http://localhost/secondary'
    page.mainFrame = () => ({}) as ReturnType<Page['mainFrame']>

    const controller = createBrowserDiagnosticsController()
    controller.observeContext(context as unknown as BrowserContext)
    context.emit('page', page as unknown as Page)
    page.emit('console', {
      type: () => 'error',
      text: () => '[secondary] failed',
      location: () => ({ url: '' }),
    } as ConsoleMessage)

    expect(controller.entries).toEqual([{
      kind: 'console',
      message: '[secondary] failed',
      url: 'http://localhost/secondary',
      blocking: true,
    }])

    controller.detachAll()
    expect(context.listenerCount('page')).toBe(0)
    expect(page.eventNames()).toEqual([])
  })

  it('records the console message source URL and falls back to the page URL', () => {
    const context = new EventEmitter() as EventEmitter & { pages(): Page[] }
    const page = new EventEmitter() as EventEmitter & Pick<Page, 'url' | 'mainFrame'>
    context.pages = () => [page as unknown as Page]
    page.url = () => 'http://localhost:5174/dashboard'
    page.mainFrame = () => ({}) as ReturnType<Page['mainFrame']>
    const controller = createBrowserDiagnosticsController()
    controller.observeContext(context as unknown as BrowserContext)

    page.emit('console', {
      type: () => 'error',
      text: () => 'materialization failed',
      location: () => ({ url: 'http://localhost:5174/api/materialize-workout' }),
    } as ConsoleMessage)
    page.emit('console', {
      type: () => 'error',
      text: () => 'dashboard failed',
      location: () => ({ url: '' }),
    } as ConsoleMessage)

    expect(controller.entries.map((entry) => entry.url)).toEqual([
      'http://localhost:5174/api/materialize-workout',
      'http://localhost:5174/dashboard',
    ])
  })

  it('marks only predicate matches emitted inside an explicit expectation scope', async () => {
    const context = new EventEmitter() as EventEmitter & { pages(): Page[] }
    const page = new EventEmitter() as EventEmitter & Pick<Page, 'url' | 'mainFrame'>
    context.pages = () => [page as unknown as Page]
    page.url = () => 'http://localhost/templates'
    page.mainFrame = () => ({}) as ReturnType<Page['mainFrame']>
    const controller = createBrowserDiagnosticsController()
    controller.observeContext(context as unknown as BrowserContext)

    await controller.runExpectingDiagnostics(
      'intentional offline failure',
      (entry) => entry.message === 'expected offline error',
      async () => {
        page.emit('console', {
          type: () => 'error',
          text: () => 'expected offline error',
          location: () => ({ url: '' }),
        } as ConsoleMessage)
        page.emit('console', {
          type: () => 'error',
          text: () => 'unexpected error',
          location: () => ({ url: '' }),
        } as ConsoleMessage)
      },
    )
    page.emit('console', {
      type: () => 'error',
      text: () => 'expected offline error',
      location: () => ({ url: '' }),
    } as ConsoleMessage)

    expect(controller.entries.map((entry) => entry.expectedBy)).toEqual([
      'intentional offline failure',
      undefined,
      undefined,
    ])
  })

  it('expects the projection 503 only from its exact endpoint source URL', async () => {
    const context = new EventEmitter() as EventEmitter & { pages(): Page[] }
    const page = new EventEmitter() as EventEmitter & Pick<Page, 'url' | 'mainFrame'>
    context.pages = () => [page as unknown as Page]
    page.url = () => 'http://localhost:5174/dashboard'
    page.mainFrame = () => ({}) as ReturnType<Page['mainFrame']>
    const controller = createBrowserDiagnosticsController()
    controller.observeContext(context as unknown as BrowserContext)
    const message = 'Failed to load resource: the server responded with a status of 503 (Service Unavailable)'

    await controller.runExpectingDiagnostics(
      'intentional projection failure',
      isExpectedWorkoutLifecycleProjectionDiagnostic,
      async () => {
        page.emit('console', {
          type: () => 'error',
          text: () => message,
          location: () => ({ url: 'http://localhost:5174/api/materialize-workout' }),
        } as ConsoleMessage)
        page.emit('console', {
          type: () => 'error',
          text: () => message,
          location: () => ({ url: 'http://localhost:5174/api/unrelated' }),
        } as ConsoleMessage)
      },
    )

    expect(controller.entries.map((entry) => entry.expectedBy)).toEqual([
      'intentional projection failure',
      undefined,
    ])
    expect(controller.entries[1]).toMatchObject({
      url: 'http://localhost:5174/api/unrelated',
      blocking: true,
    })
  })

  it('matches acknowledgement loss only for aborted closure POST requests', () => {
    expect(isExpectedWorkoutLifecycleAckLossDiagnostic({
      kind: 'requestfailed',
      message: 'net::ERR_FAILED',
      method: 'POST',
      url: 'http://localhost:5174/api/finalize-workout',
      blocking: true,
    })).toBe(true)
    expect(isExpectedWorkoutLifecycleAckLossDiagnostic({
      kind: 'requestfailed',
      message: 'net::ERR_FAILED',
      method: 'POST',
      url: 'http://127.0.0.1:5174/api/discard-session',
      blocking: true,
    })).toBe(true)
    expect(isExpectedWorkoutLifecycleAckLossDiagnostic({
      kind: 'requestfailed',
      message: 'net::ERR_FAILED',
      method: 'POST',
      url: 'http://localhost:5174/api/materialize-workout',
      blocking: true,
    })).toBe(false)
  })

  it('matches only the active-session tombstone rule rejection', () => {
    const ruleFailure = "[active session save error] FirebaseError: PERMISSION_DENIED: evaluation error at L509:24 for 'create' @ L509, false for 'create' @ L530"
    expect(isExpectedWorkoutLifecycleTombstoneDiagnostic({
      kind: 'console',
      message: ruleFailure,
      blocking: true,
    })).toBe(true)
    expect(isExpectedWorkoutLifecycleTombstoneDiagnostic({
      kind: 'console',
      message: "[active session save error] FirebaseError: PERMISSION_DENIED: false for 'update' @ L514",
      blocking: true,
    })).toBe(true)
    expect(isExpectedWorkoutLifecycleTombstoneDiagnostic({
      kind: 'console',
      message: '[active session save error] FirebaseError: PERMISSION_DENIED: missing permissions',
      blocking: true,
    })).toBe(false)
    expect(isExpectedWorkoutLifecycleTombstoneDiagnostic({
      kind: 'console',
      message: "[profile save error] FirebaseError: PERMISSION_DENIED: false for 'create' @ L530",
      blocking: true,
    })).toBe(false)
  })

  it('matches offline resource errors only for Firestore requests and its connectivity probe', () => {
    const message = 'Failed to load resource: net::ERR_INTERNET_DISCONNECTED'
    expect(isExpectedFirestoreOfflineDiagnostic({
      kind: 'console',
      message,
      url: 'http://127.0.0.1:8080/google.firestore.v1.Firestore/Write/channel?VER=8',
      blocking: true,
    })).toBe(true)
    expect(isExpectedFirestoreOfflineDiagnostic({
      kind: 'console',
      message,
      url: 'http://127.0.0.1:8080/v1/projects/demo-ironlog/databases/(default)/documents:batchGet?key=x',
      blocking: true,
    })).toBe(true)
    expect(isExpectedFirestoreOfflineDiagnostic({
      kind: 'console',
      message,
      url: 'https://www.google.com/images/cleardot.gif?zx=offline-check',
      blocking: true,
    })).toBe(true)
    expect(isExpectedFirestoreOfflineDiagnostic({
      kind: 'requestfailed',
      message: 'net::ERR_INTERNET_DISCONNECTED',
      method: 'GET',
      url: 'https://www.google.com/images/cleardot.gif?zx=offline-check',
      blocking: true,
    })).toBe(true)
    expect(isExpectedFirestoreOfflineDiagnostic({
      kind: 'console',
      message,
      url: 'http://localhost:5174/assets/unrelated.js',
      blocking: true,
    })).toBe(false)
    expect(isExpectedFirestoreOfflineDiagnostic({
      kind: 'console',
      message,
      url: 'https://www.google.com/unrelated',
      blocking: true,
    })).toBe(false)
    expect(isExpectedFirestoreOfflineDiagnostic({
      kind: 'console',
      message,
      blocking: true,
    })).toBe(false)
  })

  it('rejects an expectation scope that did not observe a matching diagnostic', async () => {
    const controller = createBrowserDiagnosticsController()
    await expect(controller.runExpectingDiagnostics(
      'missing expected failure',
      () => true,
      async () => undefined,
    )).rejects.toThrow('missing expected failure')
  })

  it('accepts an optional expectation that observed nothing', async () => {
    const controller = createBrowserDiagnosticsController()
    await expect(controller.runExpectingDiagnostics(
      'possible failure',
      () => true,
      async () => 'done',
      { required: false },
    )).resolves.toBe('done')
  })
})
