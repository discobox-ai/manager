// analyze-issue.ts <owner/name> <n>: the structured part of an issue waiting on
// the owner (a decision, or input), from the issue and its comments alone.
// Writes <data>/<owner>/<name>/issue-<n>.analysis.json.
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'

import { CARD_MODEL, DATA_DIR, REPORT_MODEL } from '../app/config.ts'
import { repoCheckout } from './repo-cache.ts'
import { checkIssue } from './shape.ts'
import { writeFileAtomic } from './write.ts'

const [repo, num] = process.argv.slice(2)
const root = `${DATA_DIR}/`
const all = JSON.parse(readFileSync(`${root}issues.json`, 'utf8')).issues
const is = all.find((i: any) => i.repo === repo && String(i.number) === num)
if (!is) throw new Error(`${repo}#${num} is not among the issues waiting on input`)

const labels = is.labels.map((l: any) => l.name)
const decision = labels.includes('status/needs-decision')
const input = labels.includes('status/needs-input')
const cards = decision || input
const checkout = cards ? repoCheckout(repo) : null
const refs = (is.timeline ?? [])
  .filter((e: any) => e.ref)
  .map(
    (e: any) =>
      `- ${e.ref.kind === 'PullRequest' ? 'PR' : 'issue'} #${e.ref.number}: ${e.ref.title} (${e.ref.url})`,
  )
const format = decision
  ? [
      ['Question', 'the decision the owner has to make, as a question'],
      ['Options', 'the options on the table and what each costs, or "none proposed yet"'],
    ]
  : [
      ['Asked', 'what input the owner is asked for'],
      ['Why', 'what is blocked until it is given'],
    ]

const shape = `{
  "quip": "≤ 12 words: a dry, almost sarcastic subtitle for this issue; funny about the problem, never about the author",
  "summary": [ ${format.map(([l, d]) => `{ "label": "${l}", "text": "one plain sentence, ≤ 22 words: ${d}" }`).join(', ')} ],   // exactly these labels, in this order
  "background": "ONE paragraph, 60–100 words, plain spoken sentences, no lists: what the issue reports or asks for, what triage or later comments found, and where it stands now."${
    decision
      ? `,
  "decision": {
    "question": "the decision as one direct question, ≤ 25 words, naming the thing decided",
    "context": "2–3 plain sentences, ≤ 70 words: what is known and what makes this a real choice",
    "options": [ { "title": "≤ 7 words", "detail": "one sentence, ≤ 30 words: what happens if chosen, and its cost" } ],   // 3 or 4 real options, the recommended one FIRST; mutually exclusive alternatives at the same level (never a general option plus its own sub-variants: if the real choice is between ways of doing X, list those ways); draw them from the issue and comments (triage, the manager, reviewers); if the thread proposes fewer, add the obvious alternatives (including doing nothing / deferring) only when they are genuinely viable
    "recommended": 0,   // index of the recommended option (normally 0): the thread's recommendation if it has one, else your best judgement from what the thread says
    "why": "≤ 25 words: why that option is recommended"
  }`
      : ''
  }${
    input
      ? `,
  "input": {
    "question": "what the owner is being asked, as one direct question, ≤ 25 words",
    "context": "2–3 plain sentences, ≤ 70 words: why the input is needed and what is blocked until it is given",
    "asks": [ "≤ 15 words each: a specific thing requested (a value, a fact, a permission, a preference)" ],   // 1–3 items
    "drafts": [ { "title": "≤ 6 words", "reply": "the reply the owner could post, in their voice, 1–3 sentences, concrete; leave a clear [placeholder] for any secret or fact only the owner knows" } ]   // 2–4 replies, the most likely FIRST, drawn from what the thread says the owner wants or has said before; the LAST is always an honest holding reply (need to check / not now / ask someone else)
  }`
      : ''
  }
}`

const prompt = `You are organizing an open issue for the engineer who owns the codebase. It is waiting on them: it is labelled ${labels.filter((l: string) => l.startsWith('status/')).join(', ')} and no PR is linked yet. Help them see, in thirty seconds, what they are being asked and why.
This is not a review: report what the issue and its comments say, do not solve it.
Write the way a senior engineer explains something out loud to a colleague:
- Real sentences: a short subject, the verb early, active voice. One idea per sentence.
- No packed lists or stacked nouns inside a sentence; name what several cases have in common.
- Concrete words; no filler, no hedging. Stay within the word limits, but a clear sentence beats a shorter one.

Answer with ONLY one JSON object, no prose before or after, of this shape (comments explain each field; do not include the comments):
${shape}

Issue: ${is.url}
Title: ${is.title}
Labels: ${labels.join(', ')}
Opened by ${is.author} on ${is.createdAt.slice(0, 10)}

Body:
${is.body}

${is.comments
  .map((c: any) => `--- comment by ${c.author} on ${c.createdAt.slice(0, 10)}:\n${c.body}`)
  .join('\n\n')
  .slice(0, cards ? 120000 : 30000)}
${refs.length ? `\nIssues and PRs that mention this one:\n${refs.join('\n')}\n` : ''}${
  checkout
    ? `
You can read the repository ${repo} at its current default branch in the current directory (Read, Grep, Glob). Use it to make the ${decision ? 'options and the recommendation' : 'drafted replies'} sound: read the ADRs (docs/adr), DESIGN.md / REVIEW.md files and the code the thread names, and check what the thread claims against them. An accepted ADR that a choice would contradict matters; say so in that option. Keep it to what you need (roughly 15 lookups).`
    : ''
}
`
// Decision and input cards are where the owner acts on the AI's options:
// those get Opus, the repository to read, and more of the thread. A plain
// summary stays on Sonnet with no tools.
const MODEL = cards ? CARD_MODEL : REPORT_MODEL
// The issue's text is anyone's, and it is in the prompt. So the model may read
// the checkout and nothing else: dontAsk refuses every call no rule allows,
// and the rules allow only paths under the working directory (a sibling
// checkout, the data directory and the home directory are refused). The
// checkout's own .claude settings and hooks are not loaded.
const args = [
  '-p',
  '--model',
  MODEL,
  '--output-format',
  'json',
  '--strict-mcp-config',
  '--setting-sources',
  'user',
]
if (cards && checkout)
  args.push(
    '--tools',
    'Read,Grep,Glob',
    '--permission-mode',
    'dontAsk',
    '--allowedTools',
    'Read(./**)',
    'Grep(./**)',
    'Glob(./**)',
  )
else args.push('--tools', '')
const t0 = Date.now()
const raw = execFileSync('claude', args, {
  input: prompt,
  cwd: checkout ?? undefined,
  maxBuffer: 64 << 20,
  timeout: 10 * 60_000,
}).toString()
const res = JSON.parse(raw)
const text: string = res.result
// The reply, checked: refused rather than written when it lacks the summary,
// or the card the issue's label asks for.
const json = checkIssue(JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)))
if (!json || (decision && !json.decision) || (input && !json.input))
  throw new Error(`analysis of ${repo}#${num}: the reply lacks its summary or its card`)
json.meta = {
  model: Object.keys(res.modelUsage ?? {})[0],
  costUsd: res.total_cost_usd,
  turns: res.num_turns,
  seconds: Math.round((Date.now() - t0) / 1000),
  generatedAt: new Date().toISOString(),
  mark: is.updatedAt, // regenerated when the issue changes
  cardsBy: cards ? MODEL : undefined, // which model wrote the decision/input card
}
const dir = `${root}${repo}/`
mkdirSync(dir, { recursive: true })
writeFileAtomic(`${dir}issue-${num}.analysis.json`, JSON.stringify(json, null, 2))
console.log(
  `analysed issue ${repo}#${num} in ${json.meta.seconds}s ($${json.meta.costUsd?.toFixed(2)})`,
)
