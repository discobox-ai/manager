// The model gets the prompt alone. Codex itself needs its inference transport
// and authentication, but has no tools for acting on the prompt.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { ANALYSIS_PROVIDER } from '../app/config.ts'

export function runCodex(prompt: string, model: string) {
  const cwd = mkdtempSync(join(tmpdir(), 'dashboard-codex-'))
  const output = join(cwd, 'answer.json')
  const start = Date.now()
  const env: NodeJS.ProcessEnv = {
    HOME: cwd,
    CODEX_HOME: resolve(process.env.DASHBOARD_CODEX_HOME || join(homedir(), '.codex')),
    PATH: process.env.PATH,
  }
  for (const key of [
    'OPENAI_API_KEY',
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
    // CLI table overrides merge with system configuration. Check before
    // sending the prompt and require no configured MCP servers. The list
    // includes user settings, which can mask a system server as disabled.
    // Listing may inspect OAuth metadata. This step has no inference
    // traffic, so give its HTTP client an unreachable proxy.
    const offline = 'http://127.0.0.1:0'
    const mcp: unknown = JSON.parse(
      execFileSync('codex', ['mcp', 'list', '--json'], {
        cwd,
        env: {
          ...env,
          HTTP_PROXY: offline,
          HTTPS_PROXY: offline,
          ALL_PROXY: offline,
          NO_PROXY: '',
        },
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 15_000,
      }),
    )
    if (!Array.isArray(mcp) || mcp.length !== 0)
      throw new Error(
        'dashboard Codex requires an auth home and system configuration without MCP servers',
      )

    execFileSync(
      'codex',
      [
        '--strict-config',
        '-c',
        'approval_policy="never"',
        '-c',
        'web_search="disabled"',
        '-c',
        'project_doc_max_bytes=0',
        '-c',
        'shell_environment_policy.inherit="none"',
        '--disable',
        'shell_tool',
        '--disable',
        'unified_exec',
        '--disable',
        'view_image',
        '--disable',
        'apps',
        '--disable',
        'browser_use',
        '--disable',
        'in_app_browser',
        '--disable',
        'computer_use',
        '--disable',
        'code_mode',
        '--disable',
        'request_permissions_tool',
        '--disable',
        'plugins',
        '--disable',
        'hooks',
        '--disable',
        'multi_agent',
        '--disable',
        'multi_agent_v2',
        '--disable',
        'memories',
        '--enable',
        'skip_host_skill_discovery',
        'exec',
        '--ignore-user-config',
        '--ignore-rules',
        '--ephemeral',
        '--skip-git-repo-check',
        '--sandbox',
        'read-only',
        '--model',
        model,
        '--output-last-message',
        output,
        '-',
      ],
      {
        cwd,
        env,
        input: prompt,
        stdio: ['pipe', 'ignore', 'ignore'],
        timeout: 10 * 60_000,
      },
    )
    const answer = readFileSync(output, 'utf8').trim()
    const fenced = /^```(?:json)?\s*([\s\S]+?)\s*```$/i.exec(answer)
    return {
      value: JSON.parse(fenced?.[1] ?? answer),
      meta: {
        provider: ANALYSIS_PROVIDER,
        model,
        seconds: Math.round((Date.now() - start) / 1000),
        generatedAt: new Date().toISOString(),
      },
    }
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
}
