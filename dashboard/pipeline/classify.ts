// Deterministic path → bucket rules, shared by the pipeline and the app.
export type Bucket = 'code' | 'tests' | 'docs' | 'skills' | 'ci-build'

export function bucketOf(path: string): Bucket {
  // Agent skills: anything in a skills/ directory, or a SKILL.md, except Go code.
  if (!/\.go$/.test(path) && (/(^|\/)skills\//.test(path) || /(^|\/)SKILL\.md$/.test(path)))
    return 'skills'
  if (/(_test\.go|\.test\.[tj]sx?|\.bats)$/.test(path) || /(^|\/)(test|testdata)\//.test(path))
    return 'tests'
  if (/\.md$/.test(path) || /^docs\//.test(path)) return 'docs'
  if (
    /^\.github\/|(^|\/)Taskfile[^/]*\.ya?ml$|(^|\/)Dockerfile|(^|\/)go\.(mod|sum|work)$|^flake\.|^\.discobox\/|^scripts\/|\.nix$/.test(
      path,
    )
  )
    return 'ci-build'
  return 'code'
}

export function adrFileOf<T extends { path: string; status: string }>(files: T[]): T | undefined {
  if (!files.every((f) => f.path.endsWith('.md'))) return undefined
  return files.find(
    (f) =>
      /^docs\/adr\/.+\.md$/.test(f.path) && !f.path.endsWith('README.md') && f.status === 'added',
  )
}

// The summary's fixed shape, picked from the PR title's conventional-commit type.
export const SUMMARY_FORMATS: Record<string, [string, string][]> = {
  fix: [
    ['Broken', 'what was wrong, as the user or operator saw it'],
    ['Fix', 'what the change does about it'],
  ],
  feat: [
    ['Before', 'what was missing or impossible'],
    ['Now', 'what you can do or see now'],
  ],
  adr: [
    ['Question', 'the design question this ADR answers'],
    ['Decision', 'what it decides, in one breath'],
  ],
  docs: [
    ['Documents', 'what is now written down'],
    ['Why', 'what was unclear or wrong before'],
  ],
  refactor: [
    ['Was', 'the shape of the code before'],
    ['Now', 'the shape now; behaviour unchanged unless said'],
  ],
  perf: [
    ['Slow', 'what was slow, with numbers if any'],
    ['Faster because', 'the change that speeds it up'],
  ],
  other: [
    ['Changes', 'what changes'],
    ['Why', 'why it was needed'],
  ],
}

export function summaryKind(title: string, isAdr: boolean): string {
  if (isAdr) return 'adr'
  const t = title.match(/^(\w+)(\([^)]*\))?!?:/)?.[1]?.toLowerCase() ?? ''
  return t in SUMMARY_FORMATS ? t : 'other'
}
