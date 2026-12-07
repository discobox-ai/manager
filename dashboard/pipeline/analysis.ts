import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

import { ANALYSIS_PROVIDER } from '../app/config.ts'
import { codexAnswer } from './codex.ts'

// The credential for the headless run: an API key, else the Claude Code
// OAuth token, from the environment or the harness's own credentials file (a
// discobox puts a placeholder there that its proxy swaps for the token).
export function claudeAuth(
  env: NodeJS.ProcessEnv = process.env,
  credentialsFile = join(homedir(), '.claude', '.credentials.json'),
): NodeJS.ProcessEnv {
  if (env.ANTHROPIC_API_KEY) return { ANTHROPIC_API_KEY: env.ANTHROPIC_API_KEY }
  if (env.CLAUDE_CODE_OAUTH_TOKEN) return { CLAUDE_CODE_OAUTH_TOKEN: env.CLAUDE_CODE_OAUTH_TOKEN }
  try {
    const token = JSON.parse(readFileSync(credentialsFile, 'utf8')).claudeAiOauth?.accessToken
    if (typeof token === 'string' && token) return { CLAUDE_CODE_OAUTH_TOKEN: token }
  } catch {}
  throw new Error(
    'dashboard Claude needs ANTHROPIC_API_KEY or a Claude Code OAuth token for headless analysis',
  )
}

function claudeAnswer(prompt: string, model: string, cwd: string, commonEnv: NodeJS.ProcessEnv) {
  const auth = claudeAuth()
  const raw = execFileSync(
    'claude',
    [
      // --bare reads only an API key. With the OAuth token the run stays
      // isolated without it: an empty config dir and cwd, no setting
      // sources, tools or MCP servers.
      ...(auth.ANTHROPIC_API_KEY ? ['--bare'] : []),
      '--disable-slash-commands',
      '-p',
      '--model',
      model,
      '--output-format',
      'json',
      '--tools',
      '',
      '--disallowedTools',
      '*',
      '--permission-mode',
      'dontAsk',
      '--strict-mcp-config',
      '--mcp-config',
      '{"mcpServers":{}}',
      '--setting-sources',
      '',
      '--no-session-persistence',
    ],
    {
      cwd,
      env: {
        ...commonEnv,
        CLAUDE_CONFIG_DIR: join(cwd, 'claude'),
        ...auth,
        CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
        CLAUDE_CODE_DISABLE_OFFICIAL_MARKETPLACE_AUTOINSTALL: '1',
        CLAUDE_CODE_DISABLE_REFUSAL_FALLBACK: '1',
      },
      input: prompt,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'ignore'],
      timeout: 10 * 60_000,
      maxBuffer: 64 << 20,
    },
  )
  const result = JSON.parse(raw)
  if (result.is_error !== false || typeof result.result !== 'string')
    throw new Error('dashboard Claude did not return a successful analysis')
  // Do not cache an answer billed to a substituted model.
  const models = Object.keys(result.modelUsage ?? {})
  if (models.length !== 1 || models[0] !== model)
    throw new Error('dashboard Claude did not report the requested model')
  return result.result as string
}

export function runAnalysis(prompt: string, model: string, provider = ANALYSIS_PROVIDER) {
  const cwd = mkdtempSync(join(tmpdir(), 'dashboard-analysis-'))
  const start = Date.now()
  const env: NodeJS.ProcessEnv = { HOME: cwd, PATH: process.env.PATH }
  for (const key of [
    'HTTPS_PROXY',
    'HTTP_PROXY',
    'ALL_PROXY',
    'NO_PROXY',
    'SSL_CERT_FILE',
    'SSL_CERT_DIR',
  ]) {
    if (process.env[key]) env[key] = process.env[key]
  }
  try {
    const answer = (provider === 'claude' ? claudeAnswer : codexAnswer)(
      prompt,
      model,
      cwd,
      env,
    ).trim()
    const fenced = /^```(?:json)?\s*([\s\S]+?)\s*```$/i.exec(answer)
    return {
      value: JSON.parse(fenced?.[1] ?? answer),
      meta: {
        provider,
        model,
        seconds: Math.round((Date.now() - start) / 1000),
        generatedAt: new Date().toISOString(),
      },
    }
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
}
