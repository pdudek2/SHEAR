import { describe, expect, it } from 'vitest'
import { apiPaths, liveProblems } from '../check-live'

const site = (answers: Record<string, () => Response>) => async (url: string) => answers[new URL(url).pathname]!()
const page = () => new Response('<div id="root"></div>')
const refused = () => new Response('{}', { status: 405 })

describe('live check after a deploy', () => {
  it('covers every API function', () => {
    expect(apiPaths()).toHaveLength(12)
    expect(apiPaths()).toContain('/api/finalize-workout')
  })

  it('names what is broken and passes a healthy site', async () => {
    expect(await liveProblems('https://x.test', ['/api/a'], site({ '/': page, '/api/a': refused }))).toEqual([])
    expect(await liveProblems('https://x.test', ['/api/a', '/api/b', '/api/c'], site({
      '/': () => new Response('Not found', { status: 404 }),
      '/api/a': () => new Response('', { status: 500 }),
      '/api/b': page,
      '/api/c': () => { throw new Error('no answer') },
    }))).toEqual([
      '/: status 404, no app page', '/api/a: status 500 instead of 405', '/api/b: status 200 instead of 405', '/api/c: no answer',
    ])
  })
})
