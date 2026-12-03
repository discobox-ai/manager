// A read-only checkout of a repository's default branch, for the AI to read
// when it writes decision and input cards (ADRs, DESIGN.md, the code a thread
// names). Blobless clone under <data>/repos, refreshed from GitHub at
// most every 30 minutes.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { DATA_DIR } from '../app/config.ts'

// Where repo's checkout is (or will be), whether or not it exists yet.
export const checkoutDir = (repo: string): string => join(DATA_DIR, 'repos', repo)
const auth = [
  '-c',
  'credential.helper=',
  '-c',
  `credential.helper=!f() { echo username=x-access-token; echo "password=$GH_TOKEN"; }; f`,
]

export function repoCheckout(repo: string): string | null {
  const dir = checkoutDir(repo)
  const stamp = join(dir, '.git', 'prr-fetched')
  try {
    if (!existsSync(join(dir, '.git'))) {
      mkdirSync(dirname(dir), { recursive: true })
      execFileSync(
        'git',
        [
          ...auth,
          'clone',
          '--quiet',
          '--filter=blob:none',
          '--no-tags',
          '--single-branch',
          `https://github.com/${repo}.git`,
          dir,
        ],
        { stdio: 'ignore', timeout: 300_000 },
      )
      writeFileSync(stamp, String(Date.now()))
    } else if (
      !existsSync(stamp) ||
      Date.now() - Number(readFileSync(stamp, 'utf8')) > 30 * 60_000
    ) {
      execFileSync('git', [...auth, '-C', dir, 'fetch', '--quiet', '--no-tags', 'origin'], {
        stdio: 'ignore',
        timeout: 120_000,
      })
      execFileSync('git', ['-C', dir, 'reset', '--quiet', '--hard', 'FETCH_HEAD'], {
        stdio: 'ignore',
      })
      writeFileSync(stamp, String(Date.now()))
    }
    return dir
  } catch {
    return existsSync(join(dir, '.git')) ? dir : null // an old checkout beats none
  }
}
