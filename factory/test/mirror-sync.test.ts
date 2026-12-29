import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { MirrorGit, MirrorState } from '../src/commands/mirror-sync.ts'
import { cliMirrorGit, isDue, lastSlot, mirrorSync } from '../src/commands/mirror-sync.ts'
import { runOk } from '../src/exec.ts'

const repos = [
  { name: 'o/app', defaultBranch: 'main' },
  { name: 'o/app-security', defaultBranch: 'main', private: true, mirrorOf: 'o/app' },
]

// Commits as strings; an ancestor of X is any prefix of X.
function fakeGit(
  heads: Record<string, string>,
  pushFails = false,
  wf: Record<string, string[]> = {},
) {
  const pushed: string[] = []
  const git: MirrorGit = {
    fetch: async (_c, repo) => {
      const h = heads[repo]
      if (!h) throw new Error(`repository not found: ${repo}`)
      return h
    },
    isAncestor: async (_c, a, b) => b.startsWith(a),
    workflows: async (_c, sha) => (wf[sha] ?? []).slice(),
    push: async (_c, repo, sha) => {
      if (pushFails) throw new Error('rejected: non-fast-forward')
      pushed.push(`${repo}=${sha}`)
      heads[repo] = sha
    },
  }
  return { git, pushed }
}

function memState(s: MirrorState = { mirrors: {} }) {
  return {
    s,
    read: () => s,
    write: (x: MirrorState) => {
      s = x
    },
  }
}

const NOW = new Date('2026-12-29T13:10:00Z')
const run = (git: MirrorGit, state = memState(), apply = true) => {
  const lines: string[] = []
  return mirrorSync({
    config: { repos },
    git,
    state,
    cacheDir: '/nonexistent',
    apply,
    forceDue: false,
    now: NOW,
    print: (l) => lines.push(l),
  }).then((code) => ({ code, lines, state }))
}

test('mirror-sync: slots are 00, 06, 12 and 18 UTC; due when the last success is before the latest one', () => {
  assert.equal(lastSlot(NOW).toISOString(), '2026-12-29T12:00:00.000Z')
  assert.equal(lastSlot(new Date('2026-12-29T05:59:00Z')).toISOString(), '2026-12-29T00:00:00.000Z')
  assert.equal(isDue({ mirrors: {} }, NOW), true)
  assert.equal(isDue({ mirrors: {}, lastOk: '2026-12-29T11:59:00Z' }, NOW), true)
  assert.equal(isDue({ mirrors: {}, lastOk: '2026-12-29T12:01:00Z' }, NOW), false)
})

test('mirror-sync: behind fast-forwards; equal does nothing; success is recorded', async () => {
  const { git, pushed } = fakeGit({ 'o/app': 'abcdef9', 'o/app-security': 'abc' })
  const r = await run(git)
  assert.equal(r.code, 0)
  assert.deepEqual(pushed, ['o/app-security=abcdef9'])
  assert.match(r.lines[0]!, /fast-forwarded o\/app-security main abc\.\.abcdef9/)
  const s = r.state.read()
  assert.equal(s.lastOk, NOW.toISOString())
  assert.equal(s.mirrors['o/app-security']?.sha, 'abcdef9')
  // Not due again until 18:00.
  const again = await run(git, r.state)
  assert.deepEqual(again.lines, [])
})

test('mirror-sync: a dry run writes nothing', async () => {
  const { git, pushed } = fakeGit({ 'o/app': 'abcdef9', 'o/app-security': 'abc' })
  const r = await run(git, memState(), false)
  assert.deepEqual(pushed, [])
  assert.match(r.lines[0]!, /would fast-forward/)
  assert.equal(r.state.read().lastOk, undefined)
})

test('mirror-sync: ahead, diverged or failed is reported for an owner, never pushed', async () => {
  for (const [heads, want] of [
    [{ 'o/app': 'abc', 'o/app-security': 'abcd' }, /is ahead of o\/app/],
    [{ 'o/app': 'abcX', 'o/app-security': 'abcY' }, /has diverged from o\/app/],
    [{ 'o/app': 'abc' }, /failed to sync: repository not found/],
  ] as const) {
    const { git, pushed } = fakeGit({ ...heads })
    const r = await run(git)
    assert.equal(r.code, 1)
    assert.deepEqual(pushed, [])
    assert.match(r.lines.join('\n'), want)
    assert.match(r.lines.join('\n'), /never force-push/)
    assert.equal(r.state.read().lastOk, undefined, 'a problem keeps it due')
  }
})

test('mirror-sync: a rejected push is a problem, not a retry with force', async () => {
  const { git } = fakeGit({ 'o/app': 'abcdef9', 'o/app-security': 'abc' }, true)
  const r = await run(git)
  assert.equal(r.code, 1)
  assert.match(r.lines[0]!, /failed to sync: rejected/)
})

test('mirror-sync: no mirrors, nothing to do', async () => {
  const lines: string[] = []
  const code = await mirrorSync({
    config: { repos: [repos[0]!] },
    git: fakeGit({}).git,
    state: memState(),
    cacheDir: '/x',
    apply: true,
    forceDue: true,
    now: NOW,
    print: (l) => lines.push(l),
  })
  assert.equal(code, 0)
  assert.deepEqual(lines, [])
})

test('cliMirrorGit against local repositories: fast-forward pushes, a non-fast-forward is refused', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mirror-sync-'))
  const g = (args: string[]) => runOk(['git', ...args])
  const up = join(dir, 'up')
  const mirror = join(dir, 'mirror.git')
  await g(['init', '--quiet', '-b', 'main', up])
  const commit = async (msg: string) => {
    await g([
      '-C',
      up,
      '-c',
      'user.email=t@t',
      '-c',
      'user.name=t',
      'commit',
      '--quiet',
      '--allow-empty',
      '-m',
      msg,
    ])
    return (await g(['-C', up, 'rev-parse', 'HEAD'])).trim()
  }
  const c1 = await commit('one')
  await g(['clone', '--quiet', '--bare', up, mirror])
  const c2 = await commit('two')
  // Local paths stand in for github.com URLs.
  const git = cliMirrorGit((args) => {
    const i = args.findIndex((a) => a.startsWith('https://github.com/'))
    if (i >= 0)
      args[i] = args[i]!.replace('https://github.com/o/app-security.git', mirror).replace(
        'https://github.com/o/app.git',
        up,
      )
    return runOk(args)
  })
  const cache = join(dir, 'cache.git')
  assert.equal(await git.fetch(cache, 'o/app', 'main'), c2)
  assert.equal(await git.fetch(cache, 'o/app-security', 'main'), c1)
  assert.equal(await git.isAncestor(cache, c1, c2), true)
  assert.equal(await git.isAncestor(cache, c2, c1), false)
  await git.push(cache, 'o/app-security', c2, 'main')
  assert.equal((await g(['--git-dir', mirror, 'rev-parse', 'main'])).trim(), c2)
  // Rewind upstream to a sibling of c2: pushing it is not a fast-forward.
  await g(['-C', up, 'reset', '--quiet', '--hard', c1])
  const c3 = await commit('three')
  await git.fetch(cache, 'o/app', 'main')
  await assert.rejects(git.push(cache, 'o/app-security', c3, 'main'))
  assert.equal((await g(['--git-dir', mirror, 'rev-parse', 'main'])).trim(), c2)
})

test('mirror-sync: a workflow file new since the last sync is reported once (owner, 2026-12-29)', async () => {
  const ci = '.github/workflows/ci.yml'
  const rel = '.github/workflows/release.yml'
  const heads = { 'o/app': 'abc', 'o/app-security': 'abc' }
  const { git } = fakeGit(heads, false, { abc: [ci], abcd: [ci, rel] })
  const state = memState()
  // The first sync records what's there.
  const first = await run(git, state)
  assert.deepEqual(first.lines, [])
  // Upstream adds a workflow; the sync brings it to the mirror.
  heads['o/app'] = 'abcd'
  state.s.lastOk = undefined
  const second = await run(git, state)
  assert.match(
    second.lines.join('\n'),
    /o\/app-security has a new workflow \.github\/workflows\/release\.yml/,
  )
  state.s.lastOk = undefined
  const third = await run(git, state)
  assert.deepEqual(
    third.lines.filter((l) => /new workflow/.test(l)),
    [],
  )
})
