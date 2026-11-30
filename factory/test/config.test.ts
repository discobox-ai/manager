import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ConfigError, loadConfig, parseConfig } from '../src/config.ts'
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
