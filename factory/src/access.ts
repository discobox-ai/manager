// discobox-access: the credentials this box holds. `env` prints the
// variables to export (GH_TOKEN among them); `list -json` names the secrets
// this box may delegate to the boxes it starts.
import { runOk } from './exec.ts'

/** The `export K=V` lines of `discobox-access env`, unquoted. */
export function parseExports(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const m of text.matchAll(/^export ([A-Za-z_]\w*)=(?:'([^']*)'|"([^"]*)"|(\S*))$/gm)) {
    out[m[1]!] = m[2] ?? m[3] ?? m[4] ?? ''
  }
  return out
}

let cachedEnv: Promise<Record<string, string>> | undefined

/** What `eval "$(discobox-access env)"` would export, read once per process. */
export function accessEnv(): Promise<Record<string, string>> {
  cachedEnv ??= runOk(['discobox-access', 'env'], { timeoutMs: 60_000 }).then(parseExports)
  // A failed read isn't kept, so the next caller tries again.
  cachedEnv.catch(() => (cachedEnv = undefined))
  return cachedEnv
}

/** GH_TOKEN from the environment, or from `discobox-access env`. */
export async function token(): Promise<string> {
  if (process.env.GH_TOKEN) return process.env.GH_TOKEN
  const t = (await accessEnv()).GH_TOKEN ?? ''
  if (!t) throw new Error('no GH_TOKEN: discobox-access env gave none (start §1)')
  return t
}

/**
 * Delegated GitHub secrets that are never a worker's ordinary credential:
 * the security mirrors' own (roles/README.md, Security mirrors), which
 * launch binds by name to mirror boxes only.
 */
export const NOT_ORDINARY_GITHUB = ['github-security', 'github-advisories']

/**
 * The one delegated credential that reaches api.github.com (workers, By
 * hand): its name, or '' when there is none or more than one. Never fall
 * back to `github`. The security mirrors' secrets don't count.
 */
export function delegatedGitHubSecret(listJson: string): string {
  const data = JSON.parse(listJson) as {
    credentials?: { name?: string; purpose?: string; hosts?: string[] }[]
  }
  const names = (data.credentials ?? [])
    .filter((c) => c.purpose === 'delegate' && (c.hosts ?? []).includes('api.github.com'))
    .map((c) => c.name ?? '')
    .filter((n) => !NOT_ORDINARY_GITHUB.includes(n))
  return names.length === 1 ? (names[0] ?? '') : ''
}
