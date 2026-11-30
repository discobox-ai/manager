import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  localHashes,
  parseMd5sum,
  refreshSkills,
  staleCount,
  targets,
} from '../src/commands/refresh-skills.ts'
import { FakeDiscobox, box } from './helpers.ts'

function skills(): string {
  const dir = mkdtempSync(join(tmpdir(), 'skills-'))
  for (const [name, text] of [
    ['merge-gate', 'gate v2'],
    ['norm', 'norm v1'],
  ]) {
    mkdirSync(join(dir, name!))
    writeFileSync(join(dir, name!, 'SKILL.md'), text!)
  }
  return dir
}

test('hashes: ours against md5sum in the box; a missing skill counts as stale', () => {
  const mine = localHashes(skills())
  const theirs = parseMd5sum(
    `${mine.get('norm/SKILL.md')}  norm/SKILL.md\n0123456789abcdef0123456789abcdef  merge-gate/SKILL.md\n`,
  )
  assert.equal(staleCount(mine, theirs), 1)
  assert.equal(staleCount(mine, new Map()), 2)
  // discobox exec answers through a terminal: CRLF line ends.
  assert.equal(parseMd5sum(`${mine.get('norm/SKILL.md')}  norm/SKILL.md\r\n`).size, 1)
})

test('targets: every running long-lived box, or the boxes named; never a stopped one', () => {
  const gate = box({ job: 'merge-gate' }, { state: 'running' })
  const n = box({ job: 'norm' }, { state: 'stopped' })
  const w = box({ job: 'deliver' }, { state: 'running' })
  assert.deepEqual(
    targets([gate, n, w], []).map((t) => t.id),
    [gate.id],
  )
  const named = targets([gate, n], [n.id, `discobox:///${gate.id}`])
  assert.match(named[0]?.refused ?? '', /stopped: a copy would start it/)
  assert.equal(named[1]?.box?.id, gate.id)
})

async function refresh(apply: boolean, dirty = '') {
  const gate = box({ job: 'merge-gate' }, { state: 'running' })
  const dbx = new FakeDiscobox([gate])
  const out: string[] = []
  const code = await refreshSkills({
    dbx,
    skillsDir: skills(),
    dirty: () => Promise.resolve(dirty),
    ids: [],
    apply,
    print: (l) => out.push(l),
    printErr: (l) => out.push(l),
  })
  return { code, out, calls: dbx.calls, gate }
}

test('a dry run reads hashes only; --apply copies into both skill directories', async () => {
  const dry = await refresh(false)
  assert.deepEqual(
    dry.calls.map((c) => c[0]),
    ['exec'],
  )
  assert.match(dry.out[0] ?? '', /2 skills behind/)
  const wet = await refresh(true)
  const cps = wet.calls.filter((c) => c[0] === 'cp')
  assert.deepEqual(
    cps.map((c) => c[2]),
    [`${wet.gate.id}:.claude/skills/`, `${wet.gate.id}:.agents/skills/`],
  )
  assert.equal((cps[0]?.[1] as string[]).length, 2)
  assert.match(wet.out[0] ?? '', /updated \(2 skills changed\)/)
})

test('uncommitted worker-skills: refused, nothing touched', async () => {
  const r = await refresh(true, ' M worker-skills/norm/SKILL.md')
  assert.equal(r.code, 1)
  assert.deepEqual(r.calls, [])
})
