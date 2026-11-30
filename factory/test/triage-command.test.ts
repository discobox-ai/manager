import assert from 'node:assert/strict'
import { test } from 'node:test'
import { planTriageApply, resolveRepo, triageApply } from '../src/commands/triage.ts'
import type { IssueDetail, IssueReader } from '../src/github.ts'
import { LABELS } from '../src/labels.ts'
import { MemoryWakeLog } from '../src/state.ts'
import { APP, FakeDiscobox, FakeGitHub, box, config, detail } from './helpers.ts'

const VERDICT = '**Triage:** type/bug · priority/medium · size small\n\n**Next:** ready to deliver'

const reader = (d: IssueDetail): IssueReader => ({
  readIssue: () => Promise.resolve(d),
  readQueue: () => Promise.reject(new Error('not read')),
})

const issue5 = (over: Partial<IssueDetail> = {}) =>
  detail({
    number: 5,
    labels: ['status/ready'],
    comments: [{ author: 'the-bot', at: '2026-11-29T10:00:00Z', body: VERDICT }],
    repoLabels: LABELS.map((l) => l.name),
    ...over,
  })

test('by hand: the last verdict, whatever label came since, and its triage box retired', async () => {
  const b = box({ issue: '5', job: 'triage' }, { createdAt: '2026-11-29T09:00:00Z' })
  const acts = await planTriageApply(
    { config: config(), gh: reader(issue5()), dbx: new FakeDiscobox([b]) },
    APP,
    5,
  )
  assert.deepEqual(
    acts.map((a) => a.kind),
    ['label', 'retireBox'],
  )
  const l = acts[0]
  assert.ok(l?.kind === 'label')
  assert.deepEqual(l.add, ['priority/medium', 'type/bug'])
})

test('no verdict, a closed issue, or a repository not migrated: an error, nothing done', async () => {
  const deps = (d: IssueDetail) => ({ config: config(), gh: reader(d), dbx: new FakeDiscobox([]) })
  await assert.rejects(
    planTriageApply(deps(issue5({ comments: [] })), APP, 5),
    /no \*\*Triage:\*\*/,
  )
  await assert.rejects(planTriageApply(deps(issue5({ state: 'CLOSED' })), APP, 5), /closed/)
  await assert.rejects(
    planTriageApply(deps(issue5({ repoLabels: ['bug'] })), APP, 5),
    /not migrated/,
  )
})

test('a dry run prints and writes nothing; short repository names resolve', async () => {
  const gh = Object.assign(new FakeGitHub(), reader(issue5()))
  const out: string[] = []
  const code = await triageApply(
    {
      config: config(),
      gh,
      dbx: new FakeDiscobox([]),
      wakes: new MemoryWakeLog(),
      print: (l) => out.push(l),
      printErr: (l) => out.push(l),
    },
    'app',
    5,
    false,
  )
  assert.equal(code, 0)
  assert.deepEqual(gh.calls, [])
  assert.match(out[0] ?? '', /^triage apply: label app#5 \+priority\/medium \+type\/bug/)
  assert.equal(resolveRepo(config(), 'app'), APP)
})
