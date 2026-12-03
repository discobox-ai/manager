import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { adrFileOf, bucketOf, summaryKind } from '../pipeline/classify.ts'

describe('bucketOf', () => {
  const cases: [string, string][] = [
    ['server/internal/x/x.go', 'code'],
    ['server/internal/x/x_test.go', 'tests'],
    ['app/a.test.ts', 'tests'],
    ['test/foo.bats', 'tests'],
    ['pkg/testdata/in.json', 'tests'],
    ['docs/adr/0001-a.md', 'docs'],
    ['README.md', 'docs'],
    ['.agents/skills/x/SKILL.md', 'skills'],
    ['worker-skills/x/notes.md', 'docs'],
    ['skills/x/run.sh', 'skills'],
    ['skills/x/helper.go', 'code'],
    ['.github/workflows/ci.yml', 'ci-build'],
    ['Taskfile.yml', 'ci-build'],
    ['go.mod', 'ci-build'],
    ['.discobox/services/10-api.sh', 'ci-build'],
    ['scripts/build.sh', 'ci-build'],
  ]
  for (const [path, bucket] of cases)
    it(`${path} → ${bucket}`, () => assert.equal(bucketOf(path), bucket))
})

describe('adrFileOf', () => {
  it('finds the ADR a docs-only PR adds', () => {
    const files = [
      { path: 'docs/adr/26-12-01-123-x.md', status: 'added' },
      { path: 'docs/adr/README.md', status: 'modified' },
    ]
    assert.equal(adrFileOf(files)?.path, 'docs/adr/26-12-01-123-x.md')
  })
  it('is none when the PR also changes code', () => {
    assert.equal(
      adrFileOf([
        { path: 'docs/adr/x.md', status: 'added' },
        { path: 'a.go', status: 'modified' },
      ]),
      undefined,
    )
  })
  it('is none for an ADR that is only modified', () => {
    assert.equal(adrFileOf([{ path: 'docs/adr/x.md', status: 'modified' }]), undefined)
  })
})

describe('summaryKind', () => {
  it('takes the conventional-commit type', () => {
    assert.equal(summaryKind('fix(sync): x', false), 'fix')
    assert.equal(summaryKind('feat!: x', false), 'feat')
  })
  it('is adr for an ADR PR, whatever the title', () =>
    assert.equal(summaryKind('docs(adr): x', true), 'adr'))
  it('is other for an unknown or missing type', () => {
    assert.equal(summaryKind('chore: x', false), 'other')
    assert.equal(summaryKind('Add a thing', false), 'other')
  })
})
