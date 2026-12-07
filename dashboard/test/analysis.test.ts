import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { it } from 'node:test'

import { selectAnalysisProvider } from '../app/analysis-provider.ts'
import { ANALYSIS_PROVIDER, CARD_MODEL, DATA_DIR, REPORT_MODEL } from '../app/config.ts'
import { issueNeedsAnalysis, needsAnalysis } from '../app/data.ts'
import { failureReason } from '../app/sync.ts'
import { claudeAuth, runAnalysis } from '../pipeline/analysis.ts'
import { repoContext } from '../pipeline/repo-context.ts'
import { issue, report } from './fixtures.ts'

it('selects the Discobox primary harness unless explicitly overridden', () => {
  assert.equal(selectAnalysisProvider(undefined, 'Codex'), 'codex')
  assert.equal(selectAnalysisProvider(undefined, 'Claude Code'), 'claude')
  assert.equal(selectAnalysisProvider(undefined, 'claude'), 'claude')
  assert.equal(selectAnalysisProvider(undefined, 'mixed'), 'codex')
  assert.equal(selectAnalysisProvider(undefined, undefined), 'codex')
  assert.equal(selectAnalysisProvider('claude', 'Codex'), 'claude')
  assert.equal(selectAnalysisProvider('codex', 'Claude Code'), 'codex')
  assert.throws(() => selectAnalysisProvider('auto', 'Codex'), /DASHBOARD_ANALYSIS_PROVIDER/)
})

it('runs Claude on an API key, else the Claude Code OAuth token', () => {
  const creds = join(DATA_DIR, 'claude-credentials.json')
  const missing = join(DATA_DIR, 'no-credentials.json')
  writeFileSync(creds, JSON.stringify({ claudeAiOauth: { accessToken: 'from-file' } }))
  assert.deepEqual(claudeAuth({ ANTHROPIC_API_KEY: 'k', CLAUDE_CODE_OAUTH_TOKEN: 'o' }, creds), {
    ANTHROPIC_API_KEY: 'k',
  })
  assert.deepEqual(claudeAuth({ CLAUDE_CODE_OAUTH_TOKEN: 'o' }, creds), {
    CLAUDE_CODE_OAUTH_TOKEN: 'o',
  })
  assert.deepEqual(claudeAuth({}, creds), { CLAUDE_CODE_OAUTH_TOKEN: 'from-file' })
  assert.throws(() => claudeAuth({}, missing), /ANTHROPIC_API_KEY or a Claude Code OAuth token/)
})

it('reports why an analysis failed from the script’s error line', () => {
  const e = Object.assign(new Error('Command failed: node pipeline/analyze.ts\nat …'), {
    stderr: 'file:///x.ts:11\n    throw new Error(…)\n\nError: no credential\n    at f (x.ts:1)\n',
  })
  assert.equal(failureReason(e), 'no credential')
  assert.equal(failureReason(new Error('spawn node ENOENT')), 'spawn node ENOENT')
})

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
  const { value, meta } = runAnalysis('```json\n{"ok":true}\n```', 'gpt-6.2-sol', 'codex')
  assert.deepEqual(value, { ok: true })
  assert.equal(meta.provider, 'codex')
  assert.equal(meta.model, 'gpt-6.2-sol', 'codex')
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
  assert.throws(() => runAnalysis('invalid JSON', 'gpt-6.2-sol', 'codex'), SyntaxError)
  assert.throws(() => runAnalysis('fail', 'gpt-6.2-sol', 'codex'))
  assert.equal(existsSync(JSON.parse(readFileSync(record, 'utf8')).cwd), false)
  for (const enabled of [true, false]) {
    writeFileSync(join(DATA_DIR, 'mcp-fixture.json'), JSON.stringify([{ enabled }]))
    assert.throws(() => runAnalysis('{"ok":true}', 'gpt-6.2-sol', 'codex'), /without MCP servers/)
  }
})

it('runs Claude in isolation and refuses quota errors or model substitutions', (t) => {
  const fake = join(DATA_DIR, 'claude')
  const record = join(DATA_DIR, 'claude-launch.json')
  const codex = join(DATA_DIR, 'codex')
  const fallback = join(DATA_DIR, 'codex-fallback')
  const env = {
    PATH: process.env.PATH,
    GH_TOKEN: process.env.GH_TOKEN,
    ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
    CLAUDE_CODE_OAUTH_TOKEN: process.env.CLAUDE_CODE_OAUTH_TOKEN,
    HOME: process.env.HOME,
  }
  t.after(() => {
    for (const [key, value] of Object.entries(env)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })
  process.env.PATH = `${DATA_DIR}:${env.PATH}`
  process.env.GH_TOKEN = 'dashboard-test-credential'
  delete process.env.ANTHROPIC_API_KEY
  delete process.env.CLAUDE_CODE_OAUTH_TOKEN
  process.env.HOME = join(DATA_DIR, 'no-home') // no ~/.claude/.credentials.json
  assert.throws(() => runAnalysis('prompt', 'claude-sonnet-5-5', 'claude'), /ANTHROPIC_API_KEY/)
  process.env.ANTHROPIC_API_KEY = 'claude-test-credential'
  writeFileSync(
    codex,
    `#!${process.execPath}
require('node:fs').writeFileSync(${JSON.stringify(fallback)}, '')
`,
    { mode: 0o700 },
  )
  writeFileSync(
    fake,
    `#!${process.execPath}
const fs = require('node:fs')
const args = process.argv.slice(2)
const prompt = fs.readFileSync(0, 'utf8')
fs.writeFileSync(${JSON.stringify(record)}, JSON.stringify({
  args, prompt, cwd: process.cwd(), home: process.env.HOME,
  config: process.env.CLAUDE_CONFIG_DIR,
  hasGitHub: 'GH_TOKEN' in process.env,
  hasClaudeKey: 'ANTHROPIC_API_KEY' in process.env,
  hasOAuth: 'CLAUDE_CODE_OAUTH_TOKEN' in process.env
}))
const model = prompt === 'substitution' ? 'other-model' : args[args.indexOf('--model') + 1]
console.log(JSON.stringify({
  is_error: prompt === 'quota', result: '{"ok":true}', modelUsage: { [model]: {} }
}))
`,
    { mode: 0o700 },
  )
  const { value, meta } = runAnalysis('curated excerpts in prompt', 'claude-opus-5-5', 'claude')
  assert.deepEqual(value, { ok: true })
  assert.equal(meta.provider, 'claude')
  assert.equal(meta.model, 'claude-opus-5-5')
  const launch = JSON.parse(readFileSync(record, 'utf8'))
  assert.equal(launch.hasGitHub, false)
  assert.equal(launch.hasClaudeKey, true)
  assert.equal(launch.cwd, launch.home)
  assert.equal(launch.config, join(launch.cwd, 'claude'))
  assert.equal(launch.prompt, 'curated excerpts in prompt')
  assert.equal(existsSync(launch.cwd), false)
  assert.equal(launch.args[launch.args.indexOf('--tools') + 1], '')
  for (const flag of ['--bare', '--strict-mcp-config', '--no-session-persistence'])
    assert.ok(launch.args.includes(flag), flag)
  assert.ok(!launch.args.includes('--fallback-model'))
  assert.throws(() => runAnalysis('quota', 'claude-sonnet-5-5', 'claude'), /successful analysis/)
  assert.throws(() => runAnalysis('substitution', 'claude-sonnet-5-5', 'claude'), /requested model/)
  assert.equal(existsSync(fallback), false)

  // No API key: the Claude Code OAuth token, which --bare would not read.
  delete process.env.ANTHROPIC_API_KEY
  process.env.CLAUDE_CODE_OAUTH_TOKEN = 'claude-test-oauth'
  runAnalysis('curated excerpts in prompt', 'claude-opus-5-5', 'claude')
  const oauth = JSON.parse(readFileSync(record, 'utf8'))
  assert.equal(oauth.hasClaudeKey, false)
  assert.equal(oauth.hasOAuth, true)
  assert.ok(!oauth.args.includes('--bare'))
  for (const flag of [
    '--strict-mcp-config',
    '--no-session-persistence',
    '--disable-slash-commands',
  ])
    assert.ok(oauth.args.includes(flag), flag)
  assert.equal(oauth.config, join(oauth.cwd, 'claude'))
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
  pr.analysis.meta.provider = ANALYSIS_PROVIDER === 'claude' ? 'codex' : 'claude'
  assert.equal(needsAnalysis(pr), true)
  pr.analysis.meta.provider = ANALYSIS_PROVIDER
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
  if (REPORT_MODEL !== CARD_MODEL) assert.equal(issueNeedsAnalysis(decision), true)
  decision.analysis!.meta!.model = CARD_MODEL
  assert.equal(issueNeedsAnalysis(decision), false)
})
