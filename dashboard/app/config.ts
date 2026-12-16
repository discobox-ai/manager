// Everything the dashboard takes from its deployment, in one place: the
// repositories from the manager's own manager.yaml, and the rest from the
// environment. Shared by the server (app/) and the pipeline
// scripts it runs (pipeline/).
import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { botLogin, botLogins, loadConfig } from '../../factory/src/config.ts'
import { statusSource } from '../../factory/src/status.ts'
import { discoboxHarnessName, selectAnalysisProvider } from './analysis-provider.ts'

// manager.yaml, read and checked by factory's own parser: a missing or
// mistyped key fails here, naming it, as it does for scripts/factory.
const manager = process.env.DASHBOARD_MANAGER_YAML
  ? loadConfig(process.env.DASHBOARD_MANAGER_YAML)
  : loadConfig()

// The repositories the manager watches, owner/name; the first is the one a
// bare /pr/<n> or /issue/<n> short link means.
export const REPOS: string[] = manager.repos.map((r) => r.name)

// Who writes the comments the dashboard reads (dashboard/REVIEW.md): the
// owner (the merge bot holds their credential, and decisions are sent with
// their token), and the bot account (the merge-score box). Text alone is
// anyone's, so a comment counts only from its writer.
export const OWNER: string = manager.owner
export const BOT: string = botLogin(manager)
// Every login whose comments count as the bot's: the bot and any former bot
// account still finishing its PRs (manager.yaml github.formerBots).
export const BOTS: string[] = botLogins(manager)

// The Factory project whose Status is the truth, while manager.yaml
// `github.project` says `statusSource: project` (manager docs/labels.md,
// Status in the Factory project); null while the status/* labels are
// (app/project.ts).
export const PROJECT: { owner: string; number: number } | null =
  manager.github.project && statusSource(manager) === 'project'
    ? { owner: manager.github.project.owner, number: manager.github.project.number }
    : null

// Where collected PRs, analyses and marks are kept, and the repository
// checkouts the AI reads. Outside the checkout: the manager launches workers
// only from a clean one, and this repository is public.
export const DATA_DIR: string =
  process.env.DASHBOARD_DATA_DIR ||
  join(process.env.XDG_STATE_HOME || join(homedir(), '.local', 'state'), 'manager-dashboard')

// GitHub search qualifiers that cover exactly those repositories.
export const REPO_QUALIFIERS: string = REPOS.map((r) => `repo:${r}`).join(' ')

// How often each repository is probed. A probe that finds nothing new is a
// 304, which costs no rate limit, so this can be short.
export const POLL_MS: number = Number(process.env.DASHBOARD_POLL_SECONDS || 60) * 1000

mkdirSync(DATA_DIR, { recursive: true })

// The Go signature-diff tool (tools/sigdiff), built by the service script
// when Go is there. Without it, the PR analysis reads the patches alone.
export const SIGDIFF: string = process.env.DASHBOARD_SIGDIFF || join(DATA_DIR, 'bin', 'sigdiff')

// Host names, besides localhost, the dashboard answers to (app/hosts.ts):
// for a forward under another name.
export const ALLOWED_HOSTS: string[] = (process.env.DASHBOARD_ALLOWED_HOSTS || '').split(',')

export const PORT: number = Number(process.env.PORT || 4100)

// The GitHub OAuth app the browser signs in with (device flow). A client id is
// public; without one, signing in (and so approving) is off.
export const GITHUB_CLIENT_ID: string = process.env.DASHBOARD_GITHUB_CLIENT_ID || ''

// The primary Discobox harness is available to the dashboard service even
// when it starts outside an agent session.
const providerOverride = process.env.DASHBOARD_ANALYSIS_PROVIDER
export const ANALYSIS_PROVIDER = selectAnalysisProvider(
  providerOverride,
  providerOverride === undefined ? discoboxHarnessName() : undefined,
)
export const REPORT_MODEL: string =
  process.env.DASHBOARD_REPORT_MODEL ||
  (ANALYSIS_PROVIDER === 'claude' ? 'claude-sonnet-5-5' : 'gpt-6.2-sol')
export const CARD_MODEL: string =
  process.env.DASHBOARD_CARD_MODEL ||
  (ANALYSIS_PROVIDER === 'claude' ? 'claude-opus-5-5' : 'gpt-6.2-astra')

// The marker on a comment the dashboard posted to answer a decision or input.
export const DECISION_MARK = '<!-- prr-decision -->'
