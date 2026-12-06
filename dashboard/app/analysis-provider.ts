import { readFileSync } from 'node:fs'

export function discoboxHarnessName(): unknown {
  try {
    return JSON.parse(readFileSync('/etc/discobox/sandbox.json', 'utf8')).harness?.name
  } catch {
    return undefined
  }
}

export function selectAnalysisProvider(override: string | undefined, harnessName: unknown) {
  if (override === 'claude' || override === 'codex') return override
  if (override !== undefined) throw new Error('DASHBOARD_ANALYSIS_PROVIDER must be claude or codex')
  const name = typeof harnessName === 'string' ? harnessName.trim().toLowerCase() : ''
  return name === 'claude' || name === 'claude code' ? 'claude' : 'codex'
}
