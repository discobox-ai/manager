// The model gets the prompt alone. Codex itself needs its inference transport
// and authentication, but has no tools for acting on the prompt.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

export function codexAnswer(
  prompt: string,
  model: string,
  cwd: string,
  commonEnv: NodeJS.ProcessEnv,
) {
  const output = join(cwd, 'answer.json')
  const env: NodeJS.ProcessEnv = {
    ...commonEnv,
    CODEX_HOME: resolve(process.env.DASHBOARD_CODEX_HOME || join(homedir(), '.codex')),
    OPENAI_API_KEY: process.env.OPENAI_API_KEY,
  }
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
  return readFileSync(output, 'utf8')
}
