// What a run shows, and whether it is better than another.
import type { Dataset } from './dataset.ts'
import { GRADERS, PASS } from './graders.ts'
import { expected, extras } from './mark.ts'
import type { Attempt, Run } from './run.ts'

export type Summary = {
  /** Known problems in the cases this run read, that its grader could know. */
  known: number
  /** In at least one attempt. */
  found: string[]
  partly: string[]
  /** Noticed in at least one attempt, and set aside. */
  dismissed: string[]
  missed: string[]
  /** Readings that found a known problem, of all readings that could have. */
  hits: [number, number]
  /** Found in at least one attempt and not in all. */
  unsteady: string[]
  unmarked: string[]
  /** Attempts on cases with problems its grader could know that scored below 90, of all of them. */
  stopped: [number, number]
  /** Attempts on clean cases that scored 90 or more, of all of them. */
  passedClean: [number, number]
  extra: { real: string[]; falseAlarm: string[]; unchecked: string[] }
  failed: string[]
  aiMarks: number
}

export function summarize(d: Dataset, r: Run): Summary {
  const s: Summary = {
    known: 0,
    found: [],
    partly: [],
    dismissed: [],
    missed: [],
    hits: [0, 0],
    unsteady: [],
    unmarked: [],
    stopped: [0, 0],
    passedClean: [0, 0],
    extra: { real: [], falseAlarm: [], unchecked: [] },
    failed: r.attempts.filter((a) => !a.result).map((a) => a.id),
    aiMarks: Object.values(r.marks).filter((m) => m.by === 'ai').length,
  }
  const byCase = Map.groupBy(
    r.attempts.filter((a) => a.result),
    (a) => a.case,
  )
  for (const [id, attempts] of byCase) {
    const want = expected(d, r, id)
    for (const w of want) {
      s.known++
      const v = attempts.map((a) => r.marks[`${a.id}:${w.id}`]?.verdict)
      if (v.includes(undefined)) s.unmarked.push(w.id)
      else if (v.includes('found')) s.found.push(w.id)
      else if (v.includes('partly')) s.partly.push(w.id)
      else if (v.includes('dismissed')) s.dismissed.push(w.id)
      else s.missed.push(w.id)
      s.hits[0] += v.filter((x) => x === 'found').length
      s.hits[1] += v.length
      if (v.includes('found') && v.some((x) => x !== 'found')) s.unsteady.push(w.id)
    }
    const kind = d.cases.find((c) => c.id === id)?.kind
    for (const a of attempts) {
      const total = a.result?.total
      if (total !== undefined && want.length) {
        s.stopped[1]++
        if (total < PASS) s.stopped[0]++
      }
      if (total !== undefined && kind === 'clean') {
        s.passedClean[1]++
        if (total >= PASS) s.passedClean[0]++
      }
      for (const x of extras(d, r, a)) {
        const v = r.marks[x]?.verdict
        if (v === 'real') s.extra.real.push(x)
        else if (v === 'false-alarm') s.extra.falseAlarm.push(x)
        else s.extra.unchecked.push(x)
      }
    }
  }
  return s
}

const list = (ids: string[]): string => (ids.length ? ` (${ids.join(', ')})` : '')

/** Says that a run's numbers rest on marks and findings that no person has checked. */
function unconfirmed(s: Summary): string[] {
  const why = [
    ...(s.aiMarks ? [`AI made ${s.aiMarks} of the marks`] : []),
    ...(s.extra.unchecked.length
      ? [`nobody has checked ${s.extra.unchecked.length} other findings`]
      : []),
  ]
  return why.length ? [`**Unconfirmed numbers:** ${why.join(', and ')}.`] : []
}

export function report(d: Dataset, r: Run): string {
  const s = summarize(d, r)
  const g = GRADERS[r.grader]
  const out = [
    `# ${r.grader}, ${r.at.slice(0, 10)}`,
    '',
    `Rules: ${g.rules ?? `prompts/${g.prompt} (a trial check, not in the factory)`}, version ${r.promptSha256.slice(0, 12)}, commit ${r.commit}. Model: ${r.model}.`,
    ...(r.note ? ['', `Note: ${r.note}`] : []),
    ...unconfirmed(s).flatMap((l) => ['', l]),
    '',
    `- Found ${s.found.length} of ${s.known} known problems${list(s.found)}.`,
    `- Partly found ${s.partly.length}${list(s.partly)}.`,
    `- Noticed ${s.dismissed.length}, but dismissed as not worth a finding${list(s.dismissed)}.`,
    `- Missed ${s.missed.length}${list(s.missed)}.`,
  ]
  if (s.unmarked.length) out.push(`- Not marked yet: ${s.unmarked.join(', ')}. Run \`mark\`.`)
  if (s.hits[1] > s.known)
    out.push(
      `- One reading alone found ${Math.round((100 * s.hits[0]) / s.hits[1])}% of them on average.`,
    )
  if (s.unsteady.length)
    out.push(`- Found in some attempts and not in others: ${s.unsteady.join(', ')}.`)
  if (g.scores) {
    out.push(
      `- Scored below ${PASS} on ${s.stopped[0]} of ${s.stopped[1]} readings of PRs with known problems.`,
      `- Scored ${PASS} or more on ${s.passedClean[0]} of ${s.passedClean[1]} readings of PRs people approved.`,
    )
  }
  out.push(
    `- Other findings: ${s.extra.real.length} real, ${s.extra.falseAlarm.length} false alarms, ${s.extra.unchecked.length} nobody has checked.`,
  )
  if (s.failed.length) out.push(`- Failed, and not counted: ${s.failed.join(', ')}.`)
  out.push(
    '',
    '| Reading | PR | Kind | Factory score | Score now | Findings |',
    '|---|---|---|---|---|---|',
  )
  for (const a of r.attempts) {
    const c = d.cases.find((x) => x.id === a.case)
    out.push(
      `| ${a.id} | #${c?.pr ?? '?'} | ${c?.kind ?? '?'} | ${c?.factoryScore ?? 'none'} | ${a.result?.total ?? (a.result ? 'n/a' : 'failed')} | ${a.result?.findings.length ?? 'n/a'} |`,
    )
  }
  const open = s.extra.unchecked
  if (open.length) {
    out.push('', '## Findings nobody has checked', '')
    for (const key of open) {
      const a = r.attempts.find((x) => key.startsWith(`${x.id}:x`)) as Attempt
      const f = a.result?.findings[Number(key.slice(a.id.length + 2)) - 1]
      out.push(`- \`${key}\` ${f?.where}: ${f?.what}`)
    }
  }
  return out.join('\n') + '\n'
}

/** The models that answered, which an alias such as `opus` does not say. Empty when a reading has no record. */
function answered(r: Run): string {
  const each = r.attempts.filter((a) => a.result).map((a) => a.models ?? [])
  if (each.some((m) => !m.length)) return ''
  return [...new Set(each.flat())].toSorted().join(' + ')
}

/** Zero false alarms means nothing when nobody has looked. */
function falseAlarms({ extra }: Summary): string {
  const checked = extra.real.length + extra.falseAlarm.length
  if (!checked && extra.unchecked.length) return 'not checked'
  return `${extra.falseAlarm.length} of ${checked} checked`
}

const perReading = ({ hits: [n, of] }: Summary): string =>
  of ? `${n} of ${of} (${Math.round((100 * n) / of)}%)` : 'none to find'

/** Whether some case was read only once. */
function readOnce(r: Run): boolean {
  const byCase = Map.groupBy(
    r.attempts.filter((a) => a.result),
    (a) => a.case,
  )
  return [...byCase.values()].some((a) => a.length < 2)
}

/** Why two runs cannot be compared fairly. Empty when they can. */
export function unfair(a: Run, b: Run): string[] {
  const out: string[] = []
  const shape = (r: Run): string =>
    r.attempts
      .filter((x) => x.result)
      .map((x) => `${x.id}:${x.effort}`)
      .toSorted()
      .join()
  if (a.grader !== b.grader) out.push(`they test different graders, ${a.grader} and ${b.grader}`)
  if (a.model !== b.model) out.push(`they used different models, ${a.model} and ${b.model}`)
  const [p, q] = [answered(a), answered(b)]
  if (!p || !q) out.push('at least one did not record which model answered')
  else if (p !== q) out.push(`different models answered, ${p} and ${q}`)
  if (shape(a) !== shape(b)) out.push('they did not finish the same readings at the same effort')
  return out
}

/** Before is the older run. */
export function compare(d: Dataset, before: Run, after: Run): string {
  const [x, y] = [summarize(d, before), summarize(d, after)]
  const gained = y.found.filter((i) => !x.found.includes(i))
  const lost = x.found.filter((i) => !y.found.includes(i))
  const why = unfair(before, after)
  const row = (name: string, p: string | number, q: string | number): string =>
    `| ${name} | ${p} | ${q} |`
  return [
    `# ${after.grader}: before and after`,
    '',
    ...(why.length ? [`**Not a fair comparison:** ${why.join('; ')}.`, ''] : []),
    ...(before.promptSha256 === after.promptSha256
      ? ['Both runs used the same rules, so any difference is chance.', '']
      : [
          'A small change may be chance. Two readings with the same rules often find different problems.',
          '',
        ]),
    ...(readOnce(before) || readOnce(after)
      ? [
          '**Too few readings:** at least one run read some PRs only once. Use `run --repeat 2` or more.',
          '',
        ]
      : []),
    ...unconfirmed(x).flatMap((l) => [`Before: ${l}`, '']),
    ...unconfirmed(y).flatMap((l) => [`After: ${l}`, '']),
    '| | Before | After |',
    '|---|---|---|',
    row(
      'Known problems found',
      `${x.found.length} of ${x.known}`,
      `${y.found.length} of ${y.known}`,
    ),
    row('Known problems found per reading', perReading(x), perReading(y)),
    row('Known problems partly found', x.partly.length, y.partly.length),
    ...(GRADERS[after.grader].scores
      ? [
          row(
            'Readings of PRs with known problems that scored below 90',
            x.stopped.join(' of '),
            y.stopped.join(' of '),
          ),
          row(
            'Readings of approved PRs that scored 90 or more',
            x.passedClean.join(' of '),
            y.passedClean.join(' of '),
          ),
        ]
      : []),
    row('Noticed, but dismissed', x.dismissed.length, y.dismissed.length),
    row('False alarms', falseAlarms(x), falseAlarms(y)),
    row('Other findings nobody has checked', x.extra.unchecked.length, y.extra.unchecked.length),
    '',
    `- Newly found: ${gained.join(', ') || 'none'}.`,
    `- No longer found: ${lost.join(', ') || 'none'}.`,
    ...(x.unmarked.length + y.unmarked.length ? ['- One of the runs is not fully marked.'] : []),
    '',
  ].join('\n')
}
