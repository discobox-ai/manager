// pr-review-eval: tests the rules that grade pull requests (../README.md).
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { ask } from './claude.ts'
import { ROOT, loadDataset, saveDataset, writeJson } from './dataset.ts'
import { graderNamed } from './graders.ts'
import type { Drafts } from './load.ts'
import { accept, closedAfter, draft, resolveOnGitHub, retried, seenBefore } from './load.ts'
import { confirm, markRun } from './mark.ts'
import { fetchCommits, prepare } from './prepare.ts'
import { compare, report } from './report.ts'
import { readRun, runGrader, writeRun } from './run.ts'

const USAGE = `usage: scripts/pr-review-eval <command>

  run <review|process|steps|upgrade> [--case <id or PR>]... [--repeat N]
      Reads the saved PRs with one grader, and writes runs/<name>.json.
  mark <run.json>             AI marks the run against the answer key.
  confirm <run.json> <item>=<verdict>...
      A person's marks, each one named.
  report <run.json>           What the run found and missed.
  compare <before> <after>    Whether a rule change helped.
  load [--limit N]            Drafts new cases and answers from newly closed PRs.
                              Run again, it reads the PRs that failed.
  accept                      Adds the drafts a person said yes to.
  check                       Whether the dataset is valid. Reads no network.

  --model M (default opus), --concurrency N (default 4)
`

const LOADED = join(ROOT, 'loaded.json')
const DRAFTS = join(ROOT, 'drafts.json')
const log = (l: string): void => void process.stderr.write(l + '\n')
const print = (l: string): void => void process.stdout.write(l)

function count(name: string, text: string): number {
  const n = Number(text)
  if (!Number.isInteger(n) || n < 1) throw new Error(`--${name} must be a whole number, 1 or more`)
  return n
}

async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      case: { type: 'string', multiple: true, default: [] },
      repeat: { type: 'string', default: '1' },
      concurrency: { type: 'string', default: '4' },
      limit: { type: 'string', default: '20' },
      model: { type: 'string', default: 'opus' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  })
  const [command, ...args] = positionals
  if (values.help || !command) {
    print(USAGE)
    return values.help ? 0 : 2
  }
  const concurrency = count('concurrency', values.concurrency)
  const { model } = values
  const file = (i: number): string => {
    const path = args[i]
    if (!path) throw new Error(`${command} needs a run file`)
    return path
  }
  const d = loadDataset()

  if (command === 'check') {
    print(`${d.cases.length} cases and ${d.answers.length} answers, all valid\n`)
  } else if (command === 'run') {
    const g = graderNamed(args[0] ?? '')
    const unknown = values.case.filter(
      (w) => !d.cases.some((c) => c.id === w || String(c.pr) === w),
    )
    if (unknown.length) throw new Error(`no such case: ${unknown.join(', ')}`)
    const cases = d.cases.filter(
      (c) =>
        !values.case.length || values.case.includes(c.id) || values.case.includes(String(c.pr)),
    )
    const now = new Date()
    log(`reading ${cases.length} PRs with ${g.name}`)
    await fetchCommits(cases)
    const r = await runGrader(g, cases, {
      repeat: count('repeat', values.repeat),
      concurrency,
      model,
      now,
      ask,
      prepare: (c) => prepare(c),
      log,
    })
    const path = join(
      ROOT,
      'runs',
      `${now.toISOString().slice(0, 19).replaceAll(':', '')}-${g.name}.json`,
    )
    writeRun(path, r)
    print(path + '\n')
    return r.attempts.some((a) => a.error) ? 1 : 0
  } else if (command === 'mark') {
    const path = file(0)
    const { run, failed } = await markRun(d, readRun(path), { ask, model, concurrency, log })
    writeRun(path, run)
    print(report(d, run))
    for (const f of failed) log(`not marked: ${f}`)
    if (failed.length) log(`${failed.length} readings are not marked: run mark again`)
    return failed.length ? 1 : 0
  } else if (command === 'confirm') {
    const path = file(0)
    const marks = args.slice(1)
    if (!marks.length) throw new Error('confirm needs <item>=<verdict>')
    writeRun(path, confirm(d, readRun(path), marks))
    print(report(d, readRun(path)))
  } else if (command === 'report') {
    print(report(d, readRun(file(0))))
  } else if (command === 'compare') {
    print(compare(d, readRun(file(0)), readRun(file(1))))
  } else if (command === 'load') {
    const old = existsSync(DRAFTS) ? (JSON.parse(readFileSync(DRAFTS, 'utf8')) as Drafts) : null
    if (old && !old.failed.length)
      throw new Error(`${DRAFTS} is not accepted yet: accept it, or delete it to start again`)
    const { through } = JSON.parse(readFileSync(LOADED, 'utf8')) as { through: string }
    const closed = await closedAfter(through, old ? old.prs.length : count('limit', values.limit))
    const prs = old ? closed.filter((p) => old.failed.includes(p.number)) : closed
    log(`reading ${prs.length} PRs closed after ${through}`)
    const read = await draft(prs, { ask, model, concurrency, resolve: resolveOnGitHub })
    read.notes.push(...seenBefore(d, read.answers))
    const drafts = old ? retried(old, read) : read
    writeJson(DRAFTS, drafts)
    print(
      `${drafts.cases.length} cases and ${drafts.answers.length} answers drafted in ${DRAFTS}\n` +
        'Set each "keep" to "yes" or "no", correct what is wrong, then run accept.\n',
    )
    if (drafts.failed.length) {
      log(`could not read #${drafts.failed.join(', #')}: run load again to retry them`)
      return 1
    }
  } else if (command === 'accept') {
    const drafts = JSON.parse(readFileSync(DRAFTS, 'utf8')) as Drafts
    const next = accept(d, drafts)
    for (const l of seenBefore(d, drafts.answers)) log(l)
    saveDataset(next)
    writeJson(LOADED, { through: drafts.through })
    rmSync(DRAFTS)
    print(`the dataset now has ${next.cases.length} cases and ${next.answers.length} answers\n`)
  } else {
    throw new Error(`no command ${command}\n${USAGE}`)
  }
  return 0
}

try {
  process.exitCode = await main(process.argv.slice(2))
} catch (e) {
  log((e as Error).message)
  process.exitCode = 1
}
