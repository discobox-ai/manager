// The router with no data yet: every page answers, and short links resolve
// against the first repository in manager.yaml.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { REPOS } from '../app/config.ts'
import { router } from '../app/router.ts'

const get = (path: string) => router.fetch(new Request(new URL(path, 'http://localhost')))

describe('router', () => {
  it('serves the index', async () => {
    const res = await get('/')
    assert.equal(res.status, 200)
    assert.match(await res.text(), /<title>Dashboard<\/title>/)
  })
  it('serves the decision round', async () => assert.equal((await get('/decisions')).status, 200))
  it('serves the static files', async () => {
    const res = await get('/report.css')
    assert.equal(res.status, 200)
  })
  it('404s a repository the manager does not watch', async () =>
    assert.equal((await get('/pr/not-watched/1')).status, 404))
  it('refuses sign-in without a client id', async () => {
    const res = await router.fetch(new Request('http://localhost/auth/device', { method: 'POST' }))
    assert.equal(res.status, 503)
  })
  it("answers only to this machine's names", async () => {
    const res = await router.fetch(
      new Request('http://localhost/', { headers: { host: 'rebound.example:4100' } }),
    )
    assert.equal(res.status, 421)
    assert.equal((await router.fetch(new Request('http://127.0.0.1:4100/'))).status, 200)
  })
  it('refuses a write from another site', async () => {
    const res = await router.fetch(
      new Request('http://localhost/pr/x/1/snooze', {
        method: 'POST',
        headers: { origin: 'https://elsewhere.example', 'sec-fetch-site': 'cross-site' },
      }),
    )
    assert.equal(res.status, 403)
  })
  it('reads the repositories from manager.yaml', () =>
    assert.ok(REPOS.length > 0 && REPOS.every((r) => /^[^/]+\/[^/]+$/.test(r))))
})
