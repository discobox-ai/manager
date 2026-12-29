import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Advisory, AdvisoryApi, MirrorIssues } from '../src/commands/advisories.ts'
import { advisoriesScan, marker } from '../src/commands/advisories.ts'

const repos = [
  { name: 'o/app', defaultBranch: 'main' },
  { name: 'o/app-security', defaultBranch: 'main', private: true, mirrorOf: 'o/app' },
  { name: 'o/priv', defaultBranch: 'main', private: true },
  { name: 'o/priv-security', defaultBranch: 'main', private: true, mirrorOf: 'o/priv' },
]

const adv = (id: string, state = 'triage'): Advisory => ({
  ghsa_id: id,
  state,
  summary: 'a summary',
  severity: 'high',
  html_url: `https://github.com/o/app/security/advisories/${id}`,
  created_at: '2026-12-29T10:00:00Z',
})

function fakes(opts: {
  advisories?: Advisory[]
  issues?: { number: number; body: string }[]
  reporting?: boolean | undefined
  fail?: string
}) {
  const created: string[] = []
  const issues = [...(opts.issues ?? [])]
  const api: AdvisoryApi & MirrorIssues = {
    isPrivate: async (r) => r === 'o/priv',
    reportingEnabled: async () => ('reporting' in opts ? opts.reporting : true),
    advisories: async (r, state) => {
      if (opts.fail === r) throw new Error('GET advisories: 401 Bad credentials')
      return r === 'o/app' ? (opts.advisories ?? []).filter((a) => a.state === state) : []
    },
    issues: async () => issues,
    createIssue: async (m, title, body) => {
      const n = 100 + created.length
      created.push(`${m}#${n} ${title}`)
      issues.push({ number: n, body })
      return n
    },
  }
  return { api, created }
}

const scan = async (api: AdvisoryApi & MirrorIssues, apply = true) => {
  const lines: string[] = []
  const code = await advisoriesScan({
    config: { repos },
    api,
    mirrors: api,
    apply,
    print: (l) => lines.push(l),
  })
  return { code, lines }
}

test('advisories: one mirror issue per advisory, in triage or draft, never a second', async () => {
  const f = fakes({
    advisories: [adv('GHSA-aaaa'), adv('GHSA-bbbb', 'draft'), adv('GHSA-cccc', 'published')],
  })
  const r = await scan(f.api)
  assert.equal(r.code, 0)
  assert.deepEqual(f.created, [
    'o/app-security#100 Security advisory GHSA-aaaa on o/app',
    'o/app-security#101 Security advisory GHSA-bbbb on o/app',
  ])
  // A restart rescans and finds both by their markers.
  const again = await scan(f.api)
  assert.deepEqual(again.lines, [])
  assert.equal(f.created.length, 2)
})

test('advisories: an existing issue with the marker, open or closed, counts', async () => {
  const f = fakes({
    advisories: [adv('GHSA-aaaa')],
    issues: [{ number: 7, body: `notes\n${marker('o/app', 'GHSA-aaaa')}` }],
  })
  const r = await scan(f.api)
  assert.deepEqual(f.created, [])
  assert.deepEqual(r.lines, [])
})

test('advisories: a private upstream waits; reporting off is a problem; unreadable setting is not', async () => {
  const off = await scan(fakes({ reporting: false }).api)
  assert.equal(off.code, 1)
  assert.match(off.lines[0]!, /private vulnerability reporting is off on o\/app: tell an owner/)
  const unknown = await scan(fakes({ reporting: undefined }).api)
  assert.equal(unknown.code, 0)
})

test('advisories: a failed read is a problem and files nothing', async () => {
  const f = fakes({ advisories: [adv('GHSA-aaaa')], fail: 'o/app' })
  const r = await scan(f.api)
  assert.equal(r.code, 1)
  assert.match(r.lines[0]!, /reading o\/app failed: GET advisories: 401/)
  assert.deepEqual(f.created, [])
})

test('advisories: a dry run files nothing', async () => {
  const f = fakes({ advisories: [adv('GHSA-aaaa')] })
  const r = await scan(f.api, false)
  assert.deepEqual(f.created, [])
  assert.match(r.lines[0]!, /would file "Security advisory GHSA-aaaa on o\/app" in o\/app-security/)
})
