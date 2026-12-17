// Slack for the owner (owner, 2026-12-09: "send a message to a Slack channel
// when user interaction is needed", "notified immediately when someone
// @-messages you"). Two halves:
//
// - notify: manager-slack posts each owner move to the channel, as the
//   factory's Slack app (SLACK_BOT_TOKEN, bound to this box).
// - listen: a service holds a Socket Mode connection (SLACK_APP_TOKEN) and
//   appends to slack-inbox.jsonl, which manager-slack watches, each message
//   from a person in slack.json's list: a mention, a DM, or a reply in a
//   thread the factory is in. Every person is matched by Slack user id,
//   never by name (owner, 2026-12-09), and each line carries their role:
//   `owner` and `director` may direct the factory; `triage` people may ask
//   for triage work on issues (owner, 2026-12-12); `reply` people get
//   answers and change nothing. Anyone else's message is dropped.
//
// The channel and the list live in the state directory (slack.json), not
// in this public repository.
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { stateDir } from './state.ts'

export type Role = 'owner' | 'director' | 'triage' | 'reply'
export type Person = { id: string; handle: string; role: Role }
export type SlackConfig = { channel: string; owner: string; botUser?: string; people: Person[] }

export const SLACK_CONFIG = () => join(stateDir(), 'slack.json')
export const SLACK_INBOX = () => join(stateDir(), 'slack-inbox.jsonl')
/** The threads the factory is in: it posted there, or was mentioned there. */
export const SLACK_THREADS = () => join(stateDir(), 'slack-threads.json')

export function readSlackConfig(path = SLACK_CONFIG()): SlackConfig {
  const c = JSON.parse(readFileSync(path, 'utf8')) as Partial<SlackConfig>
  if (!c.channel || !c.owner) throw new Error(`${path}: needs "channel" and "owner"`)
  const people = (c.people ?? []).filter((p) => p.id && p.role)
  // The owner is always in the list, by id, as the owner.
  if (!people.some((p) => p.id === c.owner))
    people.unshift({ id: c.owner, handle: '', role: 'owner' })
  return { channel: c.channel, owner: c.owner, botUser: c.botUser, people }
}

export function readThreads(path = SLACK_THREADS()): Set<string> {
  try {
    return new Set(JSON.parse(readFileSync(path, 'utf8')) as string[])
  } catch {
    return new Set()
  }
}

/** Remembers a thread the factory is in (the newest 500). */
export function rememberThread(ts: string, path = SLACK_THREADS()): void {
  const all = [...readThreads(path)].filter((t) => t !== ts)
  all.push(ts)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${JSON.stringify(all.slice(-500))}\n`)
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

/**
 * Splits a message into parts Slack posts whole: at most `max` characters,
 * at line breaks, and a code block cut between parts is closed at the end of
 * one and opened again at the start of the next (2026-12-09: a 4,100-character
 * script came out as two messages with the fence split between them).
 */
export function splitForSlack(text: string, max = 3500): string[] {
  if (text.length <= max) return [text]
  // A line too long for a part on its own is cut into pieces first.
  const lines = text.split('\n').flatMap((l) => {
    const out: string[] = []
    for (let i = 0; i < l.length; i += max - 8) out.push(l.slice(i, i + max - 8))
    return out.length ? out : ['']
  })
  const parts: string[] = []
  let cur: string[] = []
  let len = 0
  let inCode = false
  for (const line of lines) {
    // Room for this line, its newline, and a closing fence.
    if (cur.length > 0 && len + line.length + 1 + 4 > max) {
      parts.push((inCode ? [...cur, '```'] : cur).join('\n'))
      cur = inCode ? ['```'] : []
      len = inCode ? 4 : 0
    }
    cur.push(line)
    len += line.length + 1
    if (line.trimStart().startsWith('```')) inCode = !inCode
  }
  if (cur.length > 0) parts.push(cur.join('\n'))
  return parts
}

/**
 * Issue and PR references made into links (co-owner, 2026-12-16: "Make this
 * adjustment", on a request to have them "be links in slack responses"):
 * `owner/repo#N`, `repo#N` for a watched repository, and a bare `#N`, which is
 * `defaultRepo`'s. Code (fenced or inline) and existing `<...>` links are left
 * alone. GitHub's /issues/N redirects to /pull/N for a PR.
 */
export function linkify(text: string, repos: readonly string[], defaultRepo: string): string {
  const short = new Map(repos.map((r) => [r.split('/')[1]!, r]))
  const ref = /(^|[\s(\[,;:*_])((?:([\w.-]+)\/)?([\w.-]+))?#(\d+)\b/g
  const link = (seg: string): string =>
    seg.replace(
      ref,
      (
        m,
        pre: string,
        name: string | undefined,
        owner: string | undefined,
        r: string | undefined,
        n: string,
      ) => {
        let full: string | undefined
        if (!name) full = defaultRepo
        else if (owner) full = `${owner}/${r}`
        else full = short.get(r!)
        if (!full) return m
        return `${pre}<https://github.com/${full}/issues/${n}|${name ?? ''}#${n}>`
      },
    )
  // Split out fenced blocks, inline code and existing links; link the rest.
  return text
    .split(/(```[\s\S]*?```|`[^`\n]*`|<[^>\n]*>)/)
    .map((seg, i) => (i % 2 === 1 ? seg : link(seg)))
    .join('')
}

/** Posts to the channel (in a thread with `thread`); returns the first message's ts. */
export async function postMessage(
  token: string,
  channel: string,
  text: string,
  thread?: string,
  f: Fetch = fetch,
): Promise<string> {
  let first = ''
  for (const part of splitForSlack(text)) {
    const j = await slackCall(
      'chat.postMessage',
      token,
      { channel, text: part, unfurl_links: false, ...(thread ? { thread_ts: thread } : {}) },
      f,
    )
    first ||= String(j.ts)
  }
  return first
}

/** Puts an emoji reaction (a name, no colons) on a message. */
export async function addReaction(
  token: string,
  channel: string,
  ts: string,
  name: string,
  f: Fetch = fetch,
): Promise<void> {
  await slackCall(
    'reactions.add',
    token,
    { channel, timestamp: ts, name: name.replace(/:/g, '') },
    f,
  )
}

/** A message to the factory, as the inbox keeps it. */
export type InboxMessage = {
  /** Who sent it, by Slack id and the handle on the list, and what they may do. */
  user: string
  handle: string
  role: Role
  channel: string
  ts: string
  /**
   * The thread to answer in: the message's own thread, or the message itself;
   * '' for a DM outside a thread, answered in the conversation.
   */
  thread: string
  text: string
  at: string
}

/**
 * Reads one Socket Mode frame: the envelope to acknowledge, and the message
 * in it to keep, if any: a mention, a DM, or a reply in one of `threads`,
 * from a person on the list. Anyone else's, a bot's, an edit, and every other
 * event come back without a message.
 */
export function readFrame(
  raw: string,
  people: Person[],
  threads: Set<string> = new Set(),
  now = new Date(),
  /**
   * The owner's channel, whose every message the factory reads, mention or
   * not (owner, 2026-12-11: "a channel that norm pays attention to"; a
   * question there with no mention was dropped).
   */
  home?: string,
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
  // A message with a file attached is a person speaking too (2026-12-17: a
  // triage member's DM with a screenshot, subtype file_share, never reached
  // the inbox). Every other subtype (an edit, a join, a bot's) is not.
  const plain = kind === 'message' && (!e.subtype || e.subtype === 'file_share') && !e.bot_id
  const dm = plain && e.channel_type === 'im'
  const inThread =
    plain &&
    (e.channel_type === 'channel' || e.channel_type === 'group') &&
    typeof e.thread_ts === 'string' &&
    threads.has(e.thread_ts)
  const inHome =
    plain &&
    !!home &&
    e.channel === home &&
    (e.channel_type === 'channel' || e.channel_type === 'group')
  if (!(kind === 'app_mention' || dm || inThread || inHome)) return { ack }
  // By Slack id only: a display name or handle can be anyone's. Someone not
  // on the list is still heard, read-only (`reply`), if they're of this
  // workspace: a user from another organization (Slack Connect) is dropped
  // (owner, 2026-12-17: "Anyone in Slack should be able to message you",
  // then "2", full members only). Guests can't be told apart without
  // users.info, which the bot's credential doesn't reach.
  const listed = people.find((p) => p.id === e.user)
  const workspace = String((f.payload as Record<string, unknown> | undefined)?.team_id ?? '')
  const from = String(e.user_team ?? e.team ?? '')
  const external = !!workspace && !!from && from !== workspace
  if (!listed && (external || typeof e.user !== 'string' || !e.user)) return { ack }
  const who: Person = listed ?? { id: String(e.user), handle: '', role: 'reply' }
  const ts = String(e.ts ?? '')
  const files = (Array.isArray(e.files) ? (e.files as Record<string, unknown>[]) : [])
    .map((x) => String(x.name ?? x.title ?? 'a file'))
    .filter(Boolean)
  const said = String(e.text ?? '')
    .replace(/<@[A-Z0-9]+>\s*/g, '')
    .trim()
  return {
    ack,
    message: {
      user: who.id,
      handle: who.handle,
      role: who.role,
      channel: String(e.channel ?? ''),
      ts,
      // A DM is answered in the conversation itself, not in a thread under
      // it (owner, 2026-12-09), unless the owner wrote in a thread there.
      thread: dm && typeof e.thread_ts !== 'string' ? '' : String(e.thread_ts ?? ts),
      // The bot's own mention, <@U…>, is not part of what the owner said.
      // Attached files are named, so the reader knows to fetch them.
      text: files.length ? `${said}${said ? '\n' : ''}[attached: ${files.join(', ')}]` : said,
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
  /**
   * The app token, asked for again on every connect: a re-granted binding
   * gets a new sentinel, and the one this process started with stops
   * working (2026-12-09: invalid_auth on every reconnect after a restart).
   */
  appToken: () => Promise<string>,
  people: () => Person[],
  log: (l: string) => void,
  /** The owner's channel (slack.json's `channel`), read whole. */
  home: () => string | undefined = () => undefined,
): Promise<never> {
  let backoff = 1000
  // A mention in a thread the factory is in arrives twice (app_mention and
  // message): keep it once.
  const seen: string[] = []
  for (;;) {
    try {
      const { url } = (await slackCall('apps.connections.open', await appToken(), {})) as {
        url: string
      }
      await new Promise<void>((resolve) => {
        const ws = new WebSocket(url)
        ws.onopen = () => {
          backoff = 1000
          log('connected')
        }
        ws.onmessage = (ev) => {
          const r = readFrame(String(ev.data), people(), readThreads(), new Date(), home())
          if (r.ack) ws.send(JSON.stringify({ envelope_id: r.ack }))
          if (r.message && !seen.includes(r.message.ts)) {
            seen.push(r.message.ts)
            if (seen.length > 200) seen.shift()
            if (r.message.thread) rememberThread(r.message.thread)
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
