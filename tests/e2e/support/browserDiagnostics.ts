export type BrowserDiagnosticKind = 'pageerror' | 'console' | 'requestfailed'

export interface BrowserDiagnostic {
  kind: BrowserDiagnosticKind
  message: string
  url?: string
  method?: string
  blocking: boolean
  expectedBy?: string
}

const NON_BLOCKING_CONSOLE_PATTERNS = [
  /\[vite\]/i,
  /(?:chrome|moz|safari-web)-extension:\/\//i,
]

// When the SDK closes a listener, the emulator can refuse its first read or the close itself.
function isListenShutdown(text: string, url: string): boolean {
  if (!text.includes('400 (Bad Request)') || !url.startsWith('http://127.0.0.1:8080/google.firestore.v1.Firestore/Listen/channel?')) return false
  const params = new URL(url).searchParams
  const rid = params.get('RID') ?? ''
  if (rid === 'rpc') return params.get('AID') === '0'
  return params.get('TYPE') === 'terminate' && !!params.get('SID') && /^\d+$/.test(rid)
}

export function isBlockingConsole(type: string, text: string, url = ''): boolean {
  return type === 'error'
    && !isListenShutdown(text, url)
    && !NON_BLOCKING_CONSOLE_PATTERNS.some((pattern) => pattern.test(text))
}

export function isBlockingRequestFailure(
  resourceType: string,
  errorText: string,
  url = '',
  intentionalNavigationOrTeardown = false,
): boolean {
  if (resourceType === 'document' && errorText === 'net::ERR_ABORTED') return false
  // The SDK aborts its own listen channel whenever listeners change (React StrictMode subscribes, unsubscribes
  // and resubscribes on mount in development); that loses no data, unlike an aborted write channel.
  if (
    errorText === 'net::ERR_ABORTED'
    && (resourceType === 'fetch' || resourceType === 'xhr')
    && /^http:\/\/127\.0\.0\.1:8080\/google\.firestore\.v1\.Firestore\/Listen\/channel\?/.test(url)
  ) return false
  // A write channel's first back channel (RID=rpc, AID=0) only carries server responses; WebChannel aborts it itself.
  if (
    errorText === 'net::ERR_ABORTED'
    && (resourceType === 'fetch' || resourceType === 'xhr')
    && /^http:\/\/127\.0\.0\.1:8080\/google\.firestore\.v1\.Firestore\/Write\/channel\?/.test(url)
    && /[?&]RID=rpc(?:&|$)/.test(url)
    && /[?&]AID=0(?:&|$)/.test(url)
  ) return false

  const isEmulatorFirestoreChannel = (resourceType === 'fetch' || resourceType === 'xhr')
    && /^http:\/\/127\.0\.0\.1:8080\/google\.firestore\.v1\.Firestore\/(?:Listen|Write)\/channel\?/.test(url)
  const isLocalViteSourceModule = resourceType === 'script'
    && /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\/src\/.+\.[cm]?[jt]sx?(?:\?.*)?$/.test(url)
  // A dependency of a lazy page that a hover preloaded is cut off by the next navigation like its page module.
  const isLocalViteDependency = resourceType === 'script'
    && /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\/node_modules\/\.vite\/deps\/[A-Za-z0-9_.-]+\.js(?:\?.*)?$/.test(url)
  const isLocalViteProductionChunk = resourceType === 'script'
    && /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\/assets\/[A-Za-z0-9_.-]+-[A-Za-z0-9_-]{8}\.js(?:\?.*)?$/.test(url)
  const isLocalFont = resourceType === 'font'
    && /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\/(?:src\/assets\/fonts|assets)\/instrument-sans-latin(?:-ext)?(?:-[\w-]{8})?\.woff2(?:\?.*)?$/.test(url)
  const isLocalCover = (resourceType === 'image' || resourceType === 'media')
    && /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\/covers\//.test(url)
  // Coach reads its allowance on open; leaving the page drops that read, which changes nothing.
  const isLocalCoachAllowanceRead = (resourceType === 'fetch' || resourceType === 'xhr')
    && /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\/api\/ai-models$/.test(url)

  return !(
    intentionalNavigationOrTeardown
    && errorText === 'net::ERR_ABORTED'
    && (
      isEmulatorFirestoreChannel
      || isLocalViteSourceModule
      || isLocalViteDependency
      || isLocalViteProductionChunk
      || isLocalFont
      || isLocalCover
      || isLocalCoachAllowanceRead
    )
  )
}

export function formatBlockingDiagnostics(entries: BrowserDiagnostic[]): string {
  return entries
    .filter((entry) => entry.blocking)
    .map((entry) => {
      const request = entry.method && entry.url ? ` ${entry.method} ${entry.url}` : ''
      return `[${entry.kind}]${request} ${entry.message}`
    })
    .join('\n')
}
