import { execFileSync } from 'node:child_process'

// Read tracked regular blobs from HEAD. Reading objects instead of working
// tree paths also excludes symlinks, untracked files and submodule contents.
export function repoContext(checkout: string, thread: string): string {
  const git = (args: string[]) =>
    execFileSync('git', ['-C', checkout, ...args], {
      encoding: 'utf8',
      env: { ...process.env, GIT_NO_LAZY_FETCH: '1' },
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 5_000,
    })
  try {
    const paths = git(['ls-tree', '-rz', '--full-tree', 'HEAD'])
      .split('\0')
      .flatMap((entry) => {
        const match = /^100(?:644|755) blob ([a-f0-9]+)\t([^\r\n]+)$/.exec(entry)
        return match ? [{ oid: match[1], path: match[2] }] : []
      })
    const mentioned = new Set(
      (thread.match(/[\w./-]+/g) ?? []).map((word) => word.replace(/[.]+$/, '')),
    )
    const words = new Set(thread.toLowerCase().match(/[a-z0-9]{4,}/g))
    const score = (path: string) => {
      if (mentioned.has(path)) return 100
      if (path === 'DESIGN.md' || path === 'REVIEW.md') return 5
      if (!/(?:^|\/)(?:DESIGN|REVIEW)\.md$|^docs\/adr\/.*\.md$/.test(path)) return 0
      const topic = path.replace(/^docs\/adr\//, '').replace(/(?:DESIGN|REVIEW)?\.md$/, '')
      return (
        1 +
        (topic.toLowerCase().match(/[a-z0-9]{4,}/g) ?? []).filter((word) => words.has(word)).length
      )
    }
    const selected = paths
      .filter(({ path }) => !path.startsWith('.'))
      .map((entry) => ({ ...entry, score: score(entry.path) }))
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score)
    const excerpts: string[] = []
    for (const { oid, path } of selected.slice(0, 12)) {
      try {
        if (Number(git(['cat-file', '-s', oid])) > 64_000) continue
        const text = git(['cat-file', 'blob', oid])
        if (!text.includes('\0')) excerpts.push(JSON.stringify({ path, text: text.slice(0, 3500) }))
      } catch {
        // A partial checkout may lack an individual blob.
      }
    }
    return excerpts.join('\n')
  } catch {
    return ''
  }
}
