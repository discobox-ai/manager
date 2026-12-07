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
