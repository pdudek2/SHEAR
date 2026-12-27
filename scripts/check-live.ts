import { readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export const LIVE_URL = 'https://getshear.vercel.app'

type Fetch = (url: string, init: RequestInit) => Promise<Response>

export const apiPaths = () => readdirSync(fileURLToPath(new URL('../api', import.meta.url)))
  .filter((file) => file.endsWith('.ts')).map((file) => `/api/${file.slice(0, -3)}`)

// Read-only: a GET is refused with 405 by the handler itself, which proves the function and all its imports loaded.
export async function liveProblems(base: string, commit: string, paths: string[], request: Fetch = fetch): Promise<string[]> {
  const get = async (path: string, problem: (response: Response, body: string) => string | null) => {
    try {
      const response = await request(base + path, { signal: AbortSignal.timeout(20_000) })
      const found = problem(response, await response.text())
      return found ? [`${path}: ${found}`] : []
    } catch (error) {
      return [`${path}: ${error instanceof Error ? error.message : String(error)}`]
    }
  }
  const page = get('/', ({ status }, body) => {
    if (status !== 200 || !body.includes('id="root"')) return `status ${status}, no app page`
    // After a rollback Vercel keeps the old deployment live until the new one is promoted.
    const build = /name="shear-build" content="([^"]*)"/.exec(body)?.[1] ?? 'unknown'
    return build.endsWith(` ${commit}`) ? null : `serves build ${build} instead of ${commit}; if the deploy is ready, run vercel promote`
  })
  return (await Promise.all([page, ...paths.map((path) => get(path, ({ status }) => (status === 405 ? null : `status ${status} instead of 405`)))])).flat()
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const commit = process.argv[2]
  if (!commit) throw new Error('Pass the commit that should be live.')
  const paths = apiPaths()
  let problems = await liveProblems(LIVE_URL, commit, paths)
  if (problems.length) {
    // One slow cold start must not stop a release halfway.
    await new Promise((resolve) => setTimeout(resolve, 10_000))
    problems = await liveProblems(LIVE_URL, commit, paths)
  }
  if (problems.length) {
    console.error(`The live site is not healthy:\n${problems.join('\n')}`)
    process.exit(1)
  }
  console.log(`${LIVE_URL} serves ${commit} and ${paths.length} API functions.`)
}
