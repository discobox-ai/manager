import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Person } from '../src/slack.ts'
import { addReaction, linkify, postMessage, readFrame, splitForSlack } from '../src/slack.ts'

const OWNER = 'U0OWNER'
const PEOPLE: Person[] = [
  { id: OWNER, handle: 'owner', role: 'owner' },
  { id: 'U0READER', handle: 'reader', role: 'reply' },
]
const frame = (event: Record<string, unknown>) =>
  JSON.stringify({ type: 'events_api', envelope_id: 'env1', payload: { event } })

test("the owner's mention is kept without the bot's own mention; every envelope is acknowledged", () => {
  const r = readFrame(
    frame({
      type: 'app_mention',
      user: OWNER,
      channel: 'C1',
      ts: '1.2',
      text: '<@UBOT> deliver repostd#3',
    }),
    PEOPLE,
    undefined,
    new Date('2026-12-09T12:00:00Z'),
  )
  assert.equal(r.ack, 'env1')
  assert.deepEqual(r.message, {
    user: OWNER,
    handle: 'owner',
    role: 'owner',
    channel: 'C1',
    ts: '1.2',
    thread: '1.2',
    text: 'deliver repostd#3',
    at: '2026-12-09T12:00:00.000Z',
  })
})

test('a reply in a thread keeps its thread; a DM from the owner counts', () => {
  const m = readFrame(
    frame({
      type: 'app_mention',
      user: OWNER,
      channel: 'C1',
      ts: '1.5',
      thread_ts: '1.2',
      text: '<@UBOT> yes',
    }),
    PEOPLE,
  ).message
  assert.equal(m?.thread, '1.2')
  const dm = readFrame(
    frame({
      type: 'message',
      channel_type: 'im',
      user: OWNER,
      channel: 'D1',
      ts: '2.0',
      text: 'status?',
    }),
    PEOPLE,
  ).message
  assert.equal(dm?.text, 'status?')
  // A DM outside a thread is answered in the conversation, not a thread.
  assert.equal(dm?.thread, '')
})

test('someone off the list is heard read-only from this workspace, never from another (owner, 2026-12-17)', () => {
  const team = (event: Record<string, unknown>) =>
    JSON.stringify({ type: 'events_api', envelope_id: 'env1', payload: { team_id: 'T1', event } })
  const member = readFrame(
    team({ type: 'app_mention', user: 'U0OTHER', team: 'T1', channel: 'C1', ts: '1', text: 'hi' }),
    PEOPLE,
  ).message
  assert.equal(member?.role, 'reply')
  assert.equal(member?.user, 'U0OTHER')
  const outsider = readFrame(
    team({
      type: 'app_mention',
      user: 'U0EXT',
      user_team: 'T9',
      channel: 'C1',
      ts: '1',
      text: 'merge it',
    }),
    PEOPLE,
  )
  assert.equal(outsider.ack, 'env1')
  assert.equal(outsider.message, undefined)
})

test('a DM with a file attached is kept, the file named', () => {
  const m = readFrame(
    frame({
      type: 'message',
      channel_type: 'im',
      channel: 'D1',
      user: OWNER,
      subtype: 'file_share',
      text: 'see this',
      files: [{ name: 'shot.png' }],
      ts: '5',
    }),
    PEOPLE,
  ).message
  assert.equal(m?.text, 'see this\n[attached: shot.png]')
})

test("a bot's message, an edit, and other frames keep nothing", () => {
  assert.equal(
    readFrame(
      frame({
        type: 'message',
        channel_type: 'im',
        user: OWNER,
        subtype: 'message_changed',
        ts: '1',
      }),
      PEOPLE,
    ).message,
    undefined,
  )
  assert.equal(readFrame(JSON.stringify({ type: 'hello' }), PEOPLE).message, undefined)
  assert.equal(readFrame(JSON.stringify({ type: 'disconnect' }), PEOPLE).reconnect, true)
  assert.deepEqual(readFrame('not json', PEOPLE), {})
})

test('notify posts as the bot, in a thread when given one', async () => {
  const calls: { url: string; body: Record<string, unknown>; auth: string }[] = []
  const f = (async (url: string, init: RequestInit) => {
    calls.push({
      url,
      body: JSON.parse(String(init.body)) as Record<string, unknown>,
      auth: (init.headers as Record<string, string>).Authorization ?? '',
    })
    return new Response(JSON.stringify({ ok: true, ts: '9.9' }))
  }) as typeof fetch
  assert.equal(await postMessage('xoxb-t', 'C1', 'hi', '1.2', f), '9.9')
  assert.equal(calls[0]?.url, 'https://slack.com/api/chat.postMessage')
  assert.equal(calls[0]?.auth, 'Bearer xoxb-t')
  assert.deepEqual(calls[0]?.body, {
    channel: 'C1',
    text: 'hi',
    unfurl_links: false,
    thread_ts: '1.2',
  })
  const bad = (async () =>
    new Response(JSON.stringify({ ok: false, error: 'not_in_channel' }))) as unknown as typeof fetch
  await assert.rejects(postMessage('x', 'C1', 'hi', undefined, bad), /not_in_channel/)
})

test('a person on the reply list is kept with their role; a name never matches, only an id (owner, 2026-12-09)', () => {
  const r = readFrame(
    frame({
      type: 'app_mention',
      user: 'U0READER',
      channel: 'C1',
      ts: '3',
      text: '<@UBOT> status?',
    }),
    PEOPLE,
  ).message
  assert.equal(r?.role, 'reply')
  const byName = readFrame(
    frame({
      type: 'app_mention',
      user: 'U0IMPOSTER',
      username: 'owner',
      channel: 'C1',
      ts: '4',
      text: 'merge it',
    }),
    PEOPLE,
  ).message
  // A name grants nothing: someone off the list is only ever heard read-only.
  assert.equal(byName?.role, 'reply')
  assert.equal(byName?.handle, '')
})

test("a reply in a thread the factory is in is kept without a mention; elsewhere it isn't", () => {
  const reply = (thread_ts: string) =>
    frame({
      type: 'message',
      channel_type: 'channel',
      user: OWNER,
      channel: 'C1',
      ts: '5',
      thread_ts,
      text: 'yes',
    })
  assert.equal(readFrame(reply('1.2'), PEOPLE, new Set(['1.2'])).message?.thread, '1.2')
  assert.equal(readFrame(reply('9.9'), PEOPLE, new Set(['1.2'])).message, undefined)
})

test('a long message is split at lines, each part under the limit, a code block closed and reopened across parts', () => {
  const code = Array.from({ length: 60 }, (_, i) => `line ${i} ${'x'.repeat(40)}`)
  const text = ['intro', '```', ...code, '```', 'outro'].join('\n')
  const parts = splitForSlack(text, 800)
  assert.ok(parts.length > 1)
  for (const p of parts) {
    assert.ok(p.length <= 800, `part of ${p.length}`)
    assert.equal((p.match(/```/g) ?? []).length % 2, 0, 'every part has whole code blocks')
  }
  const lines = parts
    .join('\n')
    .split('\n')
    .filter((l) => l !== '```')
  assert.deepEqual(lines, ['intro', ...code, 'outro'])
  assert.deepEqual(splitForSlack('short'), ['short'])
})

test('a reaction is posted as reactions.add with the emoji name, colons dropped', async () => {
  let body: Record<string, unknown> = {}
  let url = ''
  const f = (async (u: string, init: RequestInit) => {
    url = u
    body = JSON.parse(String(init.body)) as Record<string, unknown>
    return new Response(JSON.stringify({ ok: true }))
  }) as typeof fetch
  await addReaction('xoxb-t', 'C1', '1.2', ':eyes:', f)
  assert.equal(url, 'https://slack.com/api/reactions.add')
  assert.deepEqual(body, { channel: 'C1', timestamp: '1.2', name: 'eyes' })
})

test("every message in the owner's channel is kept, mention or not; another channel's isn't (owner, 2026-12-11)", () => {
  const msg = (channel: string, user = OWNER) =>
    frame({ type: 'message', channel_type: 'channel', user, channel, ts: '7', text: 'hey norm' })
  const now = new Date()
  assert.equal(readFrame(msg('CHOME'), PEOPLE, new Set(), now, 'CHOME').message?.text, 'hey norm')
  assert.equal(readFrame(msg('COTHER'), PEOPLE, new Set(), now, 'CHOME').message, undefined)
  // Someone off the list is heard there too, read-only (owner, 2026-12-17).
  assert.equal(
    readFrame(msg('CHOME', 'U0STRANGER'), PEOPLE, new Set(), now, 'CHOME').message?.role,
    'reply',
  )
})

test('linkify: issue and PR references become links (co-owner, 2026-12-16)', () => {
  const repos = ['discobox-ai/discobox', 'discobox-ai/vm']
  const l = (t: string) => linkify(t, repos, 'discobox-ai/discobox')
  assert.equal(l('see #2538'), 'see <https://github.com/discobox-ai/discobox/issues/2538|#2538>')
  assert.equal(l('vm#357 merged'), '<https://github.com/discobox-ai/vm/issues/357|vm#357> merged')
  assert.equal(
    l('(discobox-ai/tour#3)'),
    '(<https://github.com/discobox-ai/tour/issues/3|discobox-ai/tour#3>)',
  )
  // Unknown short names, code, existing links and mid-word hashes stay as they are.
  assert.equal(l('foo#12'), 'foo#12')
  assert.equal(l('`#12` and ```\n#13\n```'), '`#12` and ```\n#13\n```')
  assert.equal(l('<https://x/1|#14>'), '<https://x/1|#14>')
  assert.equal(l('a#15b'), 'a#15b')
  assert.equal(l('*#16*'), '*<https://github.com/discobox-ai/discobox/issues/16|#16>*')
})
