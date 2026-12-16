import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  needsRaw,
  PROVIDERS,
  archilRefusal,
  parseDelegable,
  secretFor,
  type SecretRequest,
} from '../src/archil-keys.ts'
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
  const other = { ...box({ repo: 'discobox-ai/site', issue: '7', job: 'deliver' }), id: 'sbx_vm' }
  const adhoc = { ...box({ repo: 'discobox-ai/vm', job: 'adhoc' }), id: 'sbx_vm' }
  assert.match(archilRefusal(req(), [other]) ?? '', /discobox-ai\/site/)
  assert.match(archilRefusal(req(), [adhoc]) ?? '', /not a worker/)
  assert.match(archilRefusal(req(), []) ?? '', /gone/)
  assert.match(archilRefusal(req({ status: 'approved' }), [vm]) ?? '', /not pending/)
  assert.match(
    archilRefusal(req({ name: 'archil-raw', envName: 'ARCHIL_API_KEY_RAW' }), [vm]) ?? '',
    /not a provider key/,
  )
  assert.match(archilRefusal(req({ delegate: { routes: [] } }), [vm]) ?? '', /delegate/)
  assert.match(
    archilRefusal(req({ justification: 'needs the raw key value as a file' }), [vm]) ?? '',
    /raw/,
  )
  assert.match(
    archilRefusal(req({ use: { routes: [{ hosts: ['*.archil.com', 'evil.example'] }] } }), [vm]) ??
      '',
    /outside archil/,
  )
  assert.match(
    archilRefusal(req({ use: { routes: [{ hosts: ['*'] }] } }), [vm]) ?? '',
    /outside archil/,
  )
})

test('boxd, Daytona and Boat keys too, for discobox and vm workers (owner, 2026-12-11)', () => {
  const disco = {
    ...box({ repo: 'discobox-ai/discobox', issue: '2240', job: 'deliver' }),
    id: 'sbx_vm',
  }
  const ask = (envName: string, hosts: string[]) =>
    req({ name: envName.toLowerCase(), envName, use: { routes: [{ hosts }] } })
  assert.equal(archilRefusal(req(), [disco]), undefined)
  assert.equal(archilRefusal(ask('BOXD_API_KEY', ['boxd.sh', '*.boxd.sh']), [disco]), undefined)
  assert.equal(archilRefusal(ask('BOXD_TOKEN', ['boxd.sh']), [disco]), undefined)
  assert.equal(archilRefusal(ask('DAYTONA_API_KEY', ['api.daytona.com']), [disco]), undefined)
  assert.equal(archilRefusal(ask('BOAT_API_KEY', ['boat.dev']), [disco]), undefined)
  assert.match(
    archilRefusal(ask('BOAT_API_KEY', ['api.daytona.com']), [disco]) ?? '',
    /outside boat/,
  )
})

test('each provider is answered with a delegable secret whose hosts are all its own', () => {
  const list = [
    'archil-2 (ARCHIL_API_KEY → *.archil.com) [never expires]',
    'archil-2 (delegate: give it to the discoboxes you create → *.archil.com) [never expires]',
    'boxd-test4 (delegate: give it to the discoboxes you create → *.boxd.sh, boxd.sh, app.boxd.sh) [expires]',
    'github-bot (delegate: give it to the discoboxes you create → api.github.com, github.com) [expires]',
  ].join('\n')
  const d = parseDelegable(list)
  const p = (n: string) => PROVIDERS.find((x) => x.name === n)!
  assert.equal(secretFor(p('archil'), d), 'archil-2')
  assert.equal(secretFor(p('boxd'), d), 'boxd-test4')
  assert.equal(secretFor(p('daytona'), d), undefined)
})

test('needsRaw: a need now, not a later fallback (2026-12-16, #2536)', () => {
  assert.equal(needsRaw('needs the raw key value as a file'), true)
  assert.equal(needsRaw('The server reads driver.apiKey, so I need the raw value.'), true)
  assert.equal(
    needsRaw(
      'Use-only for the live run. If the run fails with the stand-in, I will ask for the raw value.',
    ),
    false,
  )
  assert.equal(needsRaw('Use-only for the live run against the provider hosts.'), false)
})
