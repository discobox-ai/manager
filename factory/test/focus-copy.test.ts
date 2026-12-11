import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { loadConfig, repoRoot } from '../src/config.ts'

// The merge bot merges only the focus (owner, 2026-12-07), from a copy of
// manager.yaml's focus kept beside its script: the copy must say the same.
test("worker-skills/merge-queue/focus is manager.yaml's focus", () => {
  const c = loadConfig()
  const full = (f: string) => {
    const [repo, n] = f.split('#')
    const name = repo!.includes('/') ? repo : c.repos.find((r) => r.name.endsWith(`/${repo}`))?.name
    return `${name}#${n}`
  }
  const copy = readFileSync(join(repoRoot, 'worker-skills/merge-queue/focus'), 'utf8')
    .split('\n')
    .filter(Boolean)
  assert.deepEqual(copy, c.focus.map(full), 'update worker-skills/merge-queue/focus with the focus')
})

// The merge bot merges on an approval from the owner, a co-owner or an
// assignee (owner, 2026-12-11): its co-owner list must be manager.yaml's.
test("the merge bot's co-owners are manager.yaml's coOwners", () => {
  const script = readFileSync(join(repoRoot, 'worker-skills/merge-queue/merge-bot'), 'utf8')
  const m = /COOWNERS=\$\{MERGE_BOT_COOWNERS:-"([^"]*)"\}/.exec(script)
  assert.ok(m, 'merge-bot sets COOWNERS')
  const c = loadConfig()
  assert.deepEqual(
    m[1]!.split(/\s+/).filter(Boolean).sort(),
    c.coOwners.map((o) => o.login).sort(),
    'update COOWNERS in worker-skills/merge-queue/merge-bot',
  )
})
