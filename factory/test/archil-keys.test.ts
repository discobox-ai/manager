import assert from 'node:assert/strict'
import { test } from 'node:test'
import { archilRefusal, type SecretRequest } from '../src/archil-keys.ts'
import { box } from './helpers.ts'

const req = (over: Partial<SecretRequest> = {}): SecretRequest => ({
  id: 'sreq_1',
  name: 'archil',
  envName: 'ARCHIL_API_KEY',
  status: 'pending',
  sandboxId: 'sbx_vm',
  use: { routes: [{ hosts: ['*.archil.com'] }] },
  delegate: null,
  ...over,
})

test("a vm worker's Archil key request is approved without the owner (owner, 2026-12-09)", () => {
  const vm = { ...box({ repo: 'discobox-ai/vm', issue: '295', job: 'deliver' }), id: 'sbx_vm' }
  assert.equal(archilRefusal(req(), [vm]), undefined)
  assert.equal(
    archilRefusal(
      req({ use: { routes: [{ hosts: ['control.green.us-east-1.aws.prod.archil.com'] }] } }),
      [vm],
    ),
    undefined,
  )
})

test('anything else still goes to the owner', () => {
  const vm = { ...box({ repo: 'discobox-ai/vm', issue: '295', job: 'deliver' }), id: 'sbx_vm' }
  const disco = {
    ...box({ repo: 'discobox-ai/discobox', issue: '2240', job: 'deliver' }),
    id: 'sbx_vm',
  }
  const adhoc = { ...box({ repo: 'discobox-ai/vm', job: 'adhoc' }), id: 'sbx_vm' }
  assert.match(archilRefusal(req(), [disco]) ?? '', /discobox-ai\/discobox/)
  assert.match(archilRefusal(req(), [adhoc]) ?? '', /not a worker/)
  assert.match(archilRefusal(req(), []) ?? '', /gone/)
  assert.match(archilRefusal(req({ status: 'approved' }), [vm]) ?? '', /not pending/)
  assert.match(
    archilRefusal(req({ name: 'boat', envName: 'BOAT_API_KEY' }), [vm]) ?? '',
    /not an Archil/,
  )
  assert.match(archilRefusal(req({ delegate: { routes: [] } }), [vm]) ?? '', /delegate/)
  assert.match(
    archilRefusal(req({ use: { routes: [{ hosts: ['*.archil.com', 'evil.example'] }] } }), [vm]) ??
      '',
    /outside Archil/,
  )
  assert.match(
    archilRefusal(req({ use: { routes: [{ hosts: ['*'] }] } }), [vm]) ?? '',
    /outside Archil/,
  )
})
