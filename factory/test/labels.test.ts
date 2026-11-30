import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { labelChanges, labelRepos, syncLabels } from '../src/commands/labels.ts'
import { repoRoot } from '../src/config.ts'
import type { LabelAdmin, RepoLabel } from '../src/github.ts'
import { LABELS, STATUS_LABELS, TYPE_LABELS } from '../src/labels.ts'
import { config } from './helpers.ts'

/** The labels docs/labels.md's tables name in their first column. */
function docLabels(): string[] {
  const md = readFileSync(join(repoRoot, 'docs', 'labels.md'), 'utf8')
  const out: string[] = []
  for (const row of md.split('\n').filter((l) => l.startsWith('| '))) {
    const first = row.split('|')[1] ?? ''
    for (const m of first.matchAll(/`([a-z0-9/-]+)`/g)) out.push(m[1]!)
  }
  return out
}

test('every label docs/labels.md names in its tables is in the label data', () => {
  const doc = docLabels()
  assert.ok(doc.length > 10, 'read the tables')
  const names = LABELS.map((l) => l.name)
  for (const l of doc)
    assert.ok(names.includes(l), `${l} is in docs/labels.md but not src/labels.ts`)
})

test('the data: unique names, six-digit colors, the migrated groups', () => {
  const names = LABELS.map((l) => l.name)
  assert.equal(new Set(names).size, names.length)
  for (const l of LABELS) assert.match(l.color, /^[0-9a-f]{6}$/, l.name)
  assert.equal(STATUS_LABELS.length, 9)
  assert.deepEqual(TYPE_LABELS, [
    'type/bug',
    'type/feature',
    'type/adr',
    'type/flake',
    'type/chore',
  ])
  assert.ok(names.includes('tracking'))
})

test('changes: create what is missing, update what differs (color case-blind), leave the rest', () => {
  const existing: RepoLabel[] = [
    { name: 'type/bug', color: '1D4ED8', description: 'Behaviour is wrong' },
    { name: 'type/feature', color: '000000', description: 'New behaviour' },
    { name: 'area/server', color: 'ffffff', description: 'not ours' },
  ]
  const { changes, same } = labelChanges('o/r', existing)
  assert.equal(same, 1)
  assert.deepEqual(
    changes.filter((c) => c.op === 'update').map((c) => c.label.name),
    ['type/feature'],
  )
  assert.equal(changes.filter((c) => c.op === 'create').length, LABELS.length - 2)
  assert.ok(!changes.some((c) => c.label.name === 'area/server'))
})

class FakeAdmin implements LabelAdmin {
  calls: string[] = []
  listLabels() {
    return Promise.resolve([] as RepoLabel[])
  }
  createLabel(repo: string, l: RepoLabel) {
    this.calls.push(`create ${repo} ${l.name}`)
    return Promise.resolve()
  }
  updateLabel(repo: string, l: RepoLabel) {
    this.calls.push(`update ${repo} ${l.name}`)
    return Promise.resolve()
  }
}

test('a dry run writes nothing; --apply creates; a repository that fails is said and the rest go on', async () => {
  const gh = new FakeAdmin()
  const out: string[] = []
  assert.equal(
    await syncLabels({
      gh,
      repos: ['o/r'],
      apply: false,
      print: (l) => out.push(l),
      printErr: () => {},
    }),
    0,
  )
  assert.deepEqual(gh.calls, [])
  assert.match(out.at(-1) ?? '', /dry run: nothing changed/)
  await syncLabels({ gh, repos: ['o/r'], apply: true, print: () => {}, printErr: () => {} })
  assert.equal(gh.calls.length, LABELS.length)
  const broken = new FakeAdmin()
  broken.listLabels = () => Promise.reject(new Error('404'))
  const errs: string[] = []
  const rc = await syncLabels({
    gh: broken,
    repos: ['o/a', 'o/b'],
    apply: true,
    print: () => {},
    printErr: (l) => errs.push(l),
  })
  assert.equal(rc, 1)
  assert.equal(errs.length, 2)
})

test('repositories: --all from manager.yaml, or named (short names too)', () => {
  const c = config()
  assert.deepEqual(
    labelRepos(c, [], true),
    c.repos.map((r) => r.name),
  )
  assert.deepEqual(labelRepos(c, ['app', 'x/y'], false), ['example-org/app', 'x/y'])
  assert.throws(() => labelRepos(c, ['nope'], false), /not a repository/)
})
