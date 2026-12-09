// Slack for the owner (owner, 2026-12-09: "send a message to a Slack channel
// when user interaction is needed", "notified immediately when someone
// @-messages you"). Two halves:
//
// - notify: manager-chat posts each owner move to the channel, as the
//   factory's Slack app (SLACK_BOT_TOKEN, bound to this box).
// - listen: a service holds a Socket Mode connection (SLACK_APP_TOKEN) and
//   appends each mention or DM from the owner to slack-inbox.jsonl, which
//   manager-chat watches. Anyone else's message is dropped: only the owner's
//   own words direct the factory (CLAUDE.md).
//
// The channel and the owner's Slack user id live in the state directory
// (slack.json), not in this public repository.
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { stateDir } from './state.ts'

export type SlackConfig = { channel: string; owner: string }

export const SLACK_CONFIG = () => join(stateDir(), 'slack.json')
export const SLACK_INBOX = () => join(stateDir(), 'slack-inbox.jsonl')

export function readSlackConfig(path = SLACK_CONFIG()): SlackConfig {
  const c = JSON.parse(readFileSync(path, 'utf8')) as Partial<SlackConfig>
  if (!c.channel || !c.owner) throw new Error(`${path}: needs "channel" and "owner"`)
  return { channel: c.channel, owner: c.owner }
}

type Fetch = typeof fetch

async function slackCall(
  method: string,
  token: string,
  body: Record<string, unknown>,
  f: Fetch = fetch,
): Promise<Record<string, unknown>> {
  const r = await f(`https://slack.com/api/${method}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json; charset=utf-8',
    },
    body: JSON.stringify(body),
  })
  const j = (await r.json()) as Record<string, unknown>
  if (j.ok !== true) throw new Error(`slack ${method}: ${String(j.error ?? r.status)}`)
  return j
}

/** Posts to the channel (in a thread with `thread`); returns the message's ts. */
export async function postMessage(
  token: string,
  channel: string,
  text: string,
  thread?: string,
  f: Fetch = fetch,
): Promise<string> {
  const j = await slackCall(
    'chat.postMessage',
    token,
    { channel, text, unfurl_links: false, ...(thread ? { thread_ts: thread } : {}) },
    f,
  )
  return String(j.ts)
}

/** A message from the owner to the factory, as the inbox keeps it. */
export type InboxMessage = {
  channel: string
  ts: string
  /** The thread to answer in: the message's own thread, or the message itself. */
  thread: string
  text: string
  at: string
}

/**
 * Reads one Socket Mode frame: the envelope to acknowledge, and the owner's
 * mention or DM in it, if any. Others' messages, bots' messages, edits and
 * every other event come back without a message.
 */
export function readFrame(
  raw: string,
  owner: string,
  now = new Date(),
): { ack?: string; message?: InboxMessage; reconnect?: boolean } {
  let f: Record<string, unknown>
  try {
    f = JSON.parse(raw) as Record<string, unknown>
  } catch {
    return {}
  }
  if (f.type === 'disconnect') return { reconnect: true }
  const ack = typeof f.envelope_id === 'string' ? f.envelope_id : undefined
  if (f.type !== 'events_api') return { ack }
  const e = ((f.payload as Record<string, unknown> | undefined)?.event ?? {}) as Record<
    string,
    unknown
  >
  const kind = e.type
  const dm = kind === 'message' && e.channel_type === 'im' && !e.subtype && !e.bot_id
  if (!(kind === 'app_mention' || dm) || e.user !== owner) return { ack }
  const ts = String(e.ts ?? '')
  return {
    ack,
    message: {
      channel: String(e.channel ?? ''),
      ts,
      thread: String(e.thread_ts ?? ts),
      // The bot's own mention, <@U…>, is not part of what the owner said.
      text: String(e.text ?? '')
        .replace(/<@[A-Z0-9]+>\s*/g, '')
        .trim(),
      at: now.toISOString(),
    },
  }
}

export function appendInbox(m: InboxMessage, path = SLACK_INBOX()): void {
  mkdirSync(dirname(path), { recursive: true })
  appendFileSync(path, `${JSON.stringify(m)}\n`)
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * Holds the Socket Mode connection for good: acknowledges every envelope,
 * keeps the owner's messages, and reconnects when Slack asks (it does every
 * few hours) or the socket drops, backing off to a minute.
 */
export async function listen(
  appToken: string,
  owner: string,
  log: (l: string) => void,
): Promise<never> {
  let backoff = 1000
  for (;;) {
    try {
      const { url } = (await slackCall('apps.connections.open', appToken, {})) as {
        url: string
      }
      await new Promise<void>((resolve) => {
        const ws = new WebSocket(url)
        ws.onopen = () => {
          backoff = 1000
          log('connected')
        }
        ws.onmessage = (ev) => {
          const r = readFrame(String(ev.data), owner)
          if (r.ack) ws.send(JSON.stringify({ envelope_id: r.ack }))
          if (r.message) {
            appendInbox(r.message)
            log(`kept ${r.message.channel}/${r.message.ts}`)
          }
          if (r.reconnect) ws.close()
        }
        ws.onclose = () => resolve()
        ws.onerror = () => resolve()
      })
      log('closed; reconnecting')
    } catch (e) {
      log(`connect failed: ${(e as Error).message}`)
    }
    await sleep(backoff)
    backoff = Math.min(backoff * 2, 60_000)
  }
}
