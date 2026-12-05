import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { it } from 'node:test'

import { ANALYSIS_PROVIDER, CARD_MODEL, DATA_DIR, REPORT_MODEL } from '../app/config.ts'
import { issueNeedsAnalysis, needsAnalysis } from '../app/data.ts'
import { runCodex } from '../pipeline/codex.ts'
import { repoContext } from '../pipeline/repo-context.ts'
import { issue, report } from './fixtures.ts'

it('passes only the prompt and inference environment to headless Codex', (t) => {
  const fake = join(DATA_DIR, 'codex')
  const record = join(DATA_DIR, 'launch.json')
  const path = process.env.PATH
  const token = process.env.GH_TOKEN
  const restore = (key: string, value: string | undefined) => {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  t.after(() => {
    restore('PATH', path)
    restore('GH_TOKEN', token)
  })
  process.env.PATH = `${DATA_DIR}:${path}`
  process.env.GH_TOKEN = 'dashboard-test-credential'
  writeFileSync(
    fake,
    `#!${process.execPath}
const fs = require('node:fs')
const args = process.argv.slice(2)
if (args[0] === 'mcp') {
  const config = ${JSON.stringify(join(DATA_DIR, 'mcp-fixture.json'))}
  console.log(fs.existsSync(config) ? fs.readFileSync(config, 'utf8') : '[]')
  process.exit(0)
}
const prompt = fs.readFileSync(0, 'utf8')
fs.writeFileSync(${JSON.stringify(record)}, JSON.stringify({
  args, prompt, cwd: process.cwd(), home: process.env.HOME, hasGitHub: 'GH_TOKEN' in process.env
}))
if (prompt === 'fail') process.exit(2)
fs.writeFileSync(args[args.indexOf('--output-last-message') + 1], prompt)
`,
    { mode: 0o700 },
  )
  const { value, meta } = runCodex('```json\n{"ok":true}\n```', REPORT_MODEL)
  assert.deepEqual(value, { ok: true })
  assert.equal(meta.provider, ANALYSIS_PROVIDER)
  assert.equal(meta.model, REPORT_MODEL)
  const launch = JSON.parse(readFileSync(record, 'utf8'))
  assert.equal(launch.hasGitHub, false)
  assert.equal(launch.cwd, launch.home)
  assert.equal(existsSync(launch.cwd), false)
  assert.equal(launch.prompt, '```json\n{"ok":true}\n```')
  for (const option of [
    '--ignore-user-config',
    '--ignore-rules',
    '--ephemeral',
    'approval_policy="never"',
    'web_search="disabled"',
    'shell_tool',
    'unified_exec',
    'apps',
    'plugins',
    'hooks',
    'read-only',
  ])
    assert.ok(launch.args.includes(option), option)
  assert.throws(() => runCodex('invalid JSON', REPORT_MODEL), SyntaxError)
  assert.throws(() => runCodex('fail', REPORT_MODEL))
  assert.equal(existsSync(JSON.parse(readFileSync(record, 'utf8')).cwd), false)
  for (const enabled of [true, false]) {
    writeFileSync(join(DATA_DIR, 'mcp-fixture.json'), JSON.stringify([{ enabled }]))
    assert.throws(() => runCodex('{"ok":true}', REPORT_MODEL), /without MCP servers/)
  }
})

it('gathers tracked file context and skips symlinks and untracked files', () => {
  const dir = join(DATA_DIR, 'repo')
  mkdirSync(dir)
  const git = (...args: string[]) => execFileSync('git', ['-C', dir, ...args], { stdio: 'ignore' })
  git('init')
  writeFileSync(join(dir, 'DESIGN.md'), 'Tracked design')
  writeFileSync(join(dir, 'source.ts'), 'Tracked source')
  writeFileSync(join(dir, 'private.txt'), 'Untracked contents')
  symlinkSync('private.txt', join(dir, 'linked.txt'))
  git('add', 'DESIGN.md', 'source.ts', 'linked.txt')
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.com', 'commit', '-m', 'fixture')
  const context = repoContext(dir, 'See source.ts, linked.txt and private.txt.')
  assert.match(context, /Tracked source/)
  assert.match(context, /Tracked design/)
  assert.doesNotMatch(context, /linked\.txt|private\.txt|Untracked contents/)
  assert.equal(repoContext(join(dir, 'unavailable'), ''), '')
})

it('reuses analyses only for the current provider, model and version', () => {
  const pr = report()
  Object.assign(pr.analysis.meta, {
    provider: ANALYSIS_PROVIDER,
    model: REPORT_MODEL,
    headSha: pr.headSha,
  })
  assert.equal(needsAnalysis(pr), false)
  assert.equal(needsAnalysis({ ...pr, headSha: 'new' }), true)
  pr.analysis.meta.model = 'previous-model'
  assert.equal(needsAnalysis(pr), true)
  const waiting = issue([])
  waiting.analysis = {
    meta: {
      provider: ANALYSIS_PROVIDER,
      model: REPORT_MODEL,
      mark: waiting.updatedAt,
      generatedAt: '',
    },
  }
  assert.equal(issueNeedsAnalysis(waiting), false)
  assert.equal(issueNeedsAnalysis({ ...waiting, updatedAt: 'new' }), true)
  delete waiting.analysis.meta!.provider
  assert.equal(issueNeedsAnalysis(waiting), true)
  const decision = issue(['status/needs-decision'], {
    analysis: {
      meta: {
        provider: ANALYSIS_PROVIDER,
        model: REPORT_MODEL,
        mark: waiting.updatedAt,
        generatedAt: '',
      },
      decision: { question: 'Which?', context: '', options: [], recommended: 0, why: '' },
    },
  })
  assert.equal(issueNeedsAnalysis(decision), true)
  decision.analysis!.meta!.model = CARD_MODEL
  assert.equal(issueNeedsAnalysis(decision), false)
})
