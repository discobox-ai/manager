// analyze.ts <n>: hand the collected PR to headless Claude with a fixed
// prompt and JSON shape; write <data>/<owner>/<repo>/<n>.analysis.json.
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { DATA_DIR, REPORT_MODEL } from '../app/config.ts'
import { checkReport } from './shape.ts'
import { writeFileAtomic } from './write.ts'
import { adrFileOf, bucketOf, SUMMARY_FORMATS, summaryKind } from './classify.ts'

const [repoArg, num] = process.argv.slice(2) // owner/name n
const dataDir = `${DATA_DIR}/${repoArg}/`
const c = JSON.parse(readFileSync(`${dataDir}${num}.collected.json`, 'utf8'))
const adrFile: any = adrFileOf(c.files)
const kind = summaryKind(c.title, !!adrFile)
const MAX_PATCH = 600 // lines per file

const files = c.files
  .map((f: any) => {
    const lines = (f.patch ?? '').split('\n')
    const patch =
      lines.length > MAX_PATCH
        ? lines.slice(0, MAX_PATCH).join('\n') + `\n… (${lines.length - MAX_PATCH} more lines)`
        : f.patch
    const changes = f.sigdiff?.changes ?? []
    const sigs = changes
      .filter((s: any) => s.status !== 'body')
      .map(
        (s: any) =>
          `  ${s.status}: ${s.base ?? ''}${s.base && s.head ? '  ⇒  ' : ''}${s.head ?? ''}`,
      )
    const bodies = changes
      .filter((s: any) => s.status === 'body')
      .map((s: any) => `${s.parent ? s.parent + '.' : ''}${s.name}`)
    return `### ${f.path}  [bucket: ${bucketOf(f.path)}, ${f.status}, +${f.additions} -${f.deletions}]
${sigs.length ? 'Signature changes:\n' + sigs.join('\n') + '\n' : ''}${bodies.length ? 'Bodies changed (same signature): ' + bodies.join(', ') + '\n' : ''}\`\`\`diff
${patch ?? '(binary or too large)'}
\`\`\``
  })
  .join('\n\n')

const shape = `{
  "quip": "≤ 12 words: a whimsical, dry, almost sarcastic subtitle for this PR, the kind a tired senior engineer mutters (e.g. 'Turns out shutdown should wait for the thing it is shutting down.', 'Nineteen files to find out where the time went.'). Funny about the code, never about the author.",
  "headline": "≤ 20 words: what changes for the system, not how",
  "background": "ONE paragraph, 60–100 words, plain spoken sentences, no lists: what the linked issue reported or asked for (and what its triage found), then what the PR description says it does about it and how it was checked. Drawn from the issue and PR text, not the code."${c.issue ? '' : ' (no issue is linked: summarise the PR description alone)'},
  "summary": [ ${SUMMARY_FORMATS[kind].map(([l, d]) => `{ "label": "${l}", "text": "one plain sentence, ≤ 18 words: ${d}" }`).join(', ')} ],   // exactly these labels, in this order. A brain refresher for someone who knew this weeks ago. No file names, symbols only if unavoidable
  "files": [ { "path": "path", "role": "key" | "mechanical", "why": "≤ 6 words" } ],   // ONE entry per file whose bucket is code. key = changes behaviour/logic; mechanical = renames, plumbing a new argument through, prop drilling, call-site updates, formatting
  "signatureNotes": [ { "key": "the signature change, as 'Parent.Name' or 'Name'", "note": "≤ 10 words: why this contract change matters" } ]   // only for the 0–5 signature changes worth a reviewer's attention${
    adrFile
      ? `,
  "adr": {
    "status": "Proposed | Accepted | ...",
    "annotations": [ { "quote": "an EXACT, verbatim substring of the ADR text (one clause, 5–25 words, inside ONE paragraph or list item, copied character for character including backticks, may span the source line wraps)", "kind": "decision" | "consequence" | "rejected" | "open", "note": "≤ 12 words: why it matters or what to watch" } ]   // 5–9, covering the decision itself, its main consequences, the alternatives rejected, and what it leaves open
  }`
      : ''
  }
}`

const prompt = `You are organizing the important information about a pull request for the engineer who owns the codebase, so they can recall what it is and where things are in two minutes. This is not a code review: report what the PR does and decides, do not critique it or look for bugs.
Write the way a senior engineer explains something out loud to a colleague:
- Real sentences: a short subject, the verb early, active voice (say who does what: "the proxy dropped…", not "…were dropped").
- One idea per sentence. No lists packed inside a sentence, no stacked nouns ("tunnel closes and upgrades still open at shutdown" is bad), no headline-speak.
- Several cases? Name what they have in common ("connections still in use when the proxy stopped"), not each one; the details sections below carry the specifics.
- Concrete words: say "audit records", not "rows"; explain jargon only if the reader would trip on it.
- No filler, no hedging, never restate a title in its detail. Stay within the word limits, but a clear sentence beats a shorter one.
${adrFile ? 'This PR is a design-only ADR PR: the ADR text will be shown in full; your job is to summarise it and annotate it.' : ''}
Everything you need is below: the description, the commits, every patch and the signature changes. You have no tools; answer from this alone.

Answer with ONLY one JSON object, no prose before or after, of this shape (comments explain each field; do not include the comments):
${shape}

PR: ${c.url}
Title: ${c.title}
Author: ${c.author}   +${c.additions} -${c.deletions}

Description:
${c.body}

${
  c.issue
    ? `Linked issue (${c.issue.relation}) #${c.issue.number}: ${c.issue.title}\n<<<\n${c.issue.body}\n${c.issue.comments
        .map((x: any) => `--- comment by ${x.author}:\n${x.body}`)
        .join('\n')
        .slice(0, 12000)}\n>>>`
    : 'No linked issue.'
}

Commits:
${c.commits.map((x: any) => '- ' + x.message.split('\n')[0]).join('\n')}

${adrFile ? `ADR text (${adrFile.path}):\n<<<\n${adrFile.headContent}\n>>>\n` : ''}
Files:
${files}
`
writeFileSync(`${dataDir}${num}.prompt.txt`, prompt)
const t0 = Date.now()
// No tools, no MCP servers: the model answers from the prompt alone.
const MODEL = REPORT_MODEL
const raw = execFileSync(
  'claude',
  [
    '-p',
    '--model',
    MODEL,
    '--output-format',
    'json',
    '--tools',
    '',
    '--strict-mcp-config',
    '--setting-sources',
    'user',
  ],
  {
    input: prompt,
    maxBuffer: 64 << 20,
  },
).toString()
const res = JSON.parse(raw)
const text: string = res.result
// The reply's JSON object, checked: a reply without the shape the page reads
// is refused, not written (the job fails, and is retried after a pause).
const json = checkReport(JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)))
if (!json) throw new Error(`analysis of ${repoArg}#${num}: the reply has no usable summary`)

// Keep only ADR quotes that really occur in the text.
if (json.adr && adrFile) {
  const before = json.adr.annotations.length
  const norm = (s: string) => s.replace(/[`*_]/g, '').replace(/\s+/g, ' ')
  const text = norm(adrFile.headContent)
  json.adr.annotations = json.adr.annotations.filter((a: any) => text.includes(norm(a.quote)))
  if (json.adr.annotations.length < before)
    console.warn(`dropped ${before - json.adr.annotations.length} ADR quotes not found verbatim`)
}
json.meta = {
  model: Object.keys(res.modelUsage ?? {})[0],
  costUsd: res.total_cost_usd,
  seconds: Math.round((Date.now() - t0) / 1000),
  generatedAt: new Date().toISOString(),
  headSha: c.headSha,
}
writeFileAtomic(`${dataDir}${num}.analysis.json`, JSON.stringify(json, null, 2))
console.log(
  `analysed ${repoArg}#${num} in ${json.meta.seconds}s ($${json.meta.costUsd?.toFixed(2)})`,
)
