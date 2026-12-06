import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { ANALYSIS_PROVIDER } from '../app/config.ts'
import { codexAnswer } from './codex.ts'

function claudeAnswer(prompt: string, model: string, cwd: string, commonEnv: NodeJS.ProcessEnv) {
  if (!process.env.ANTHROPIC_API_KEY)
    throw new Error('dashboard Claude requires ANTHROPIC_API_KEY for isolated headless analysis')
  const raw = execFileSync(
    'claude',
    [
      '--bare',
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
        ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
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
