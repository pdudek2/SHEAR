import { describe, expect, it } from 'vitest'
import { apiPaths, liveProblems } from '../check-live'

const site = (answers: Record<string, () => Response>) => async (url: string) => answers[new URL(url).pathname]!()
const page = (build = '2026-12-24 abc1234') => () => new Response(`<meta name="shear-build" content="${build}"><div id="root"></div>`)
const refused = () => new Response('{}', { status: 405 })

describe('live check after a deploy', () => {
  it('covers every API function', () => {
    expect(apiPaths()).toHaveLength(12)
    expect(apiPaths()).toContain('/api/finalize-workout')
  })

  it('names what is broken and passes a healthy site', async () => {
    expect(await liveProblems('https://x.test', 'abc1234', ['/api/a'], site({ '/': page(), '/api/a': refused }))).toEqual([])
    expect(await liveProblems('https://x.test', 'abc1234', ['/api/a', '/api/b', '/api/c'], site({
      '/': () => new Response('Not found', { status: 404 }),
      '/api/a': () => new Response('', { status: 500 }),
      '/api/b': page(),
      '/api/c': () => { throw new Error('no answer') },
    }))).toEqual([
      '/: status 404, no app page', '/api/a: status 500 instead of 405', '/api/b: status 200 instead of 405', '/api/c: no answer',
    ])
  })

  it('refuses a healthy site that still serves another build', async () => {
    const old = '/: serves build 2026-12-23 0ld0000 instead of abc1234; if the deploy is ready, run vercel promote'
    expect(await liveProblems('https://x.test', 'abc1234', [], site({ '/': page('2026-12-23 0ld0000') }))).toEqual([old])
    expect(await liveProblems('https://x.test', 'abc1234', [], site({ '/': () => new Response('<div id="root"></div>') }))).toEqual([old.replace('2026-12-23 0ld0000', 'unknown')])
  })
})
