import assert from 'node:assert/strict'
import { test } from 'node:test'
import { postMessage, readFrame } from '../src/slack.ts'

const OWNER = 'U0OWNER'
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
    OWNER,
    new Date('2026-12-09T12:00:00Z'),
  )
  assert.equal(r.ack, 'env1')
  assert.deepEqual(r.message, {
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
    OWNER,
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
    OWNER,
  ).message
  assert.equal(dm?.text, 'status?')
})

test("anyone else's message, a bot's, an edit, and other frames keep nothing", () => {
  const other = readFrame(
    frame({ type: 'app_mention', user: 'U0OTHER', channel: 'C1', ts: '1', text: 'merge it' }),
    OWNER,
  )
  assert.equal(other.ack, 'env1')
  assert.equal(other.message, undefined)
  assert.equal(
    readFrame(
      frame({
        type: 'message',
        channel_type: 'im',
        user: OWNER,
        subtype: 'message_changed',
        ts: '1',
      }),
      OWNER,
    ).message,
    undefined,
  )
  assert.equal(readFrame(JSON.stringify({ type: 'hello' }), OWNER).message, undefined)
  assert.equal(readFrame(JSON.stringify({ type: 'disconnect' }), OWNER).reconnect, true)
  assert.deepEqual(readFrame('not json', OWNER), {})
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
