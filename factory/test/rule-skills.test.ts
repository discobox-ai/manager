import assert from 'node:assert/strict'
import { test } from 'node:test'
import { skills, skillsLine } from '../src/rules/skills.ts'
import type { SkillsView } from '../src/skills.ts'
import { box, config, world } from './helpers.ts'

const MAIN = new Map([
  ['merge-gate/SKILL.md', 'aaa'],
  ['worker/SKILL.md', 'bbb'],
])

const view = (
  boxes: [string, [string, string][]][],
  over: Partial<SkillsView> = {},
): SkillsView => ({
  local: MAIN,
  boxes: new Map(boxes.map(([id, h]) => [id, new Map(h)])),
  unread: new Map(),
  ...over,
})

test('a running long-lived box behind main: copy the skills in and tell it to re-read them', () => {
  const gate = box({ job: 'merge-gate' }, { state: 'running' })
  const acts = skills.run(
    world({ boxes: [gate], skills: view([[gate.id, [['merge-gate/SKILL.md', 'old']]]]) }),
  )
  const a = acts[0]
  assert.ok(a?.kind === 'refreshSkills')
  assert.equal(a.box.id, gate.id)
  assert.equal(a.behind, 2, 'a changed skill and a missing one')
  assert.equal(a.line, skillsLine('merge-gate'))
  assert.match(a.line ?? '', /~\/\.claude\/skills\/merge-gate\/SKILL\.md/)
})

test('a box already current gets nothing', () => {
  const gate = box({ job: 'merge-gate' }, { state: 'running' })
  const w = world({ boxes: [gate], skills: view([[gate.id, [...MAIN]]]) })
  assert.deepEqual(skills.run(w), [])
})

test("Norm's skills are copied with nothing typed (only snapshots are)", () => {
  const n = box({ job: 'norm' }, { state: 'running' })
  const a = skills.run(world({ boxes: [n], skills: view([[n.id, []]]) }))[0]
  assert.ok(a?.kind === 'refreshSkills')
  assert.equal(a.line, undefined)
})

test('a checkout not at origin/main copies nothing: one check line instead', () => {
  const gate = box({ job: 'merge-gate' }, { state: 'running' })
  const blocked = "this checkout's worker-skills/ isn't origin/main's: pull or push first"
  const acts = skills.run(world({ boxes: [gate], skills: view([[gate.id, []]], { blocked }) }))
  assert.deepEqual(
    acts.map((a) => a.kind),
    ['flag'],
  )
  // Nobody behind: blocked or not, nothing to say.
  const current = view([[gate.id, [...MAIN]]], { blocked })
  assert.deepEqual(skills.run(world({ boxes: [gate], skills: current })), [])
})

test('a box whose skills could not be read is a check; no view or a stopped factory, nothing', () => {
  const gate = box({ job: 'merge-gate' }, { state: 'running' })
  const unread = view([], { unread: new Map([[gate.id, 'exec timed out']]) })
  assert.deepEqual(
    skills.run(world({ boxes: [gate], skills: unread })).map((a) => a.kind),
    ['flag'],
  )
  assert.deepEqual(skills.run(world({ boxes: [gate] })), [])
  const stopped = config((c) => {
    c.workers.stopped = true
  })
  const w = world({ config: stopped, boxes: [gate], skills: view([[gate.id, []]]) })
  assert.deepEqual(skills.run(w), [])
})
