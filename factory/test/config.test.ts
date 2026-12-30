import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  ConfigError,
  approverFor,
  loadConfig,
  mirrorFor,
  parseConfig,
  upstreamOf,
} from '../src/config.ts'
import { readFixture } from './helpers.ts'

test('the real manager.yaml parses', () => {
  const c = loadConfig()
  assert.ok(c.repos.length > 0)
  assert.equal(typeof c.workers.paused, 'boolean')
  assert.ok(c.repos.every((r) => r.name.includes('/')))
})

test('the fixture parses into typed values', () => {
  const c = parseConfig(readFixture('manager.yaml'))
  assert.equal(c.owner, 'the-owner')
  assert.equal(c.github.forkOwner, 'the-bot')
  assert.deepEqual(
    c.repos.map((r) => r.name),
    ['example-org/app', 'example-org/tools'],
  )
  assert.equal(c.workers.max, 10)
  assert.deepEqual(c.workers.pausedExcept, [])
})

test('a missing key fails loudly, naming it', () => {
  const text = readFixture('manager.yaml').replace(/^ {2}triageMax: .*$/m, '')
  assert.throws(() => parseConfig(text), {
    name: 'Error',
    message: /workers\.triageMax must be a number/,
  })
  assert.throws(() => parseConfig(text), ConfigError)
})

test('a mistyped key fails loudly, naming it', () => {
  const text = readFixture('manager.yaml').replace(/^ {2}paused: false$/m, '  paused: "no"')
  assert.throws(() => parseConfig(text), /workers\.paused must be true or false/)
  const ex = readFixture('manager.yaml').replace('pausedExcept: []', 'pausedExcept: [12, "x"]')
  assert.throws(() => parseConfig(ex), /workers\.pausedExcept\[1\] must be an issue number/)
  const repo = readFixture('manager.yaml').replace('name: example-org/app', 'name: app')
  assert.throws(() => parseConfig(repo), /is not owner\/name/)
})

test('a security mirror: private, of a watched repository, one per upstream (owner, 2026-12-29)', () => {
  const base = readFixture('manager.yaml')
  const withMirror = (extra: string) =>
    base.replace(
      '  - name: example-org/tools\n    defaultBranch: main\n',
      `  - name: example-org/tools\n    defaultBranch: main\n${extra}`,
    )
  const ok = parseConfig(
    withMirror(
      '  - name: example-org/app-security\n    defaultBranch: main\n    private: true\n    mirrorOf: example-org/app\n',
    ),
  )
  assert.equal(mirrorFor(ok, 'example-org/app')?.name, 'example-org/app-security')
  assert.equal(upstreamOf(ok, 'example-org/app-security'), 'example-org/app')
  assert.equal(upstreamOf(ok, 'example-org/app'), undefined)
  assert.throws(
    () =>
      parseConfig(
        withMirror(
          '  - name: example-org/app-security\n    defaultBranch: main\n    mirrorOf: example-org/app\n',
        ),
      ),
    /must be private: true/,
  )
  assert.throws(
    () =>
      parseConfig(
        withMirror(
          '  - name: example-org/app-security\n    defaultBranch: main\n    private: true\n    mirrorOf: example-org/nope\n',
        ),
      ),
    /isn't in repos/,
  )
  assert.throws(
    () =>
      parseConfig(
        withMirror(
          '  - name: example-org/app-security\n    defaultBranch: trunk\n    private: true\n    mirrorOf: example-org/app\n',
        ),
      ),
    /different default branches/,
  )
  assert.throws(
    () =>
      parseConfig(
        withMirror(
          '  - name: example-org/a-sec\n    defaultBranch: main\n    private: true\n    mirrorOf: example-org/app\n' +
            '  - name: example-org/b-sec\n    defaultBranch: main\n    private: true\n    mirrorOf: example-org/app\n',
        ),
      ),
    /more than one mirror/,
  )
})

test("a repository's approver stands in for the owner on its unsponsored work (owner, 2026-12-30)", () => {
  const base = readFixture('manager.yaml')
  const c = parseConfig(
    base.replace(
      '  - name: example-org/tools\n    defaultBranch: main\n',
      '  - name: example-org/tools\n    defaultBranch: main\n    approver: a-dev\n',
    ),
  )
  assert.equal(approverFor(c, 'example-org/tools'), 'a-dev')
  assert.equal(approverFor(c, 'example-org/app'), c.owner)
  assert.throws(
    () =>
      parseConfig(
        base.replace(
          '  - name: example-org/tools\n    defaultBranch: main\n',
          '  - name: example-org/tools\n    defaultBranch: main\n    approver: "a dev"\n',
        ),
      ),
    /is not a GitHub login/,
  )
  // The real manager.yaml: disco's main developer.
  assert.equal(approverFor(loadConfig(), 'discobox-ai/disco'), 'ivyjeong13')
})
