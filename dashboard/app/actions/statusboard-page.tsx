// The pipeline page: every open issue and PR across the repositories in
// manager.yaml, by the factory's status (its labels, or the Factory
// project's Status: app/project.ts) and, for a PR, its stage
// (app/statusboard.ts). Charts are SVG drawn here, with no chart library:
// nothing from a CDN runs on a page that holds the owner's token. Colours
// are the dataviz reference palette's categorical slots in fixed order,
// "no status" the neutral; every chart has its numbers in a table too.
// public/statusboard.js adds the hover tooltips.
import type { Handle } from 'remix/component'
import { unsafeHTML } from 'remix/component'

import {
  AGES,
  ageOf,
  type TileKey,
  type Tree,
  type TreeNode,
  type Board,
  GROUPS,
  type GroupKey,
  type Item,
  STAGE_TITLE,
  STATUS_TITLE,
  type Status,
  STATUSES,
} from '../statusboard.ts'
import { asset, Shell } from './report-page.tsx'
import { PROJECT } from '../config.ts'

const num = (n: number) => n.toLocaleString('en-US')
function age(h: number): string {
  if (h < 1) return `${Math.max(1, Math.round(h * 60))}m`
  if (h < 48) return `${Math.round(h)}h`
  if (h < 24 * 60) return `${Math.round(h / 24)}d`
  return `${Math.round(h / 24 / 7)}w`
}
const shortRepo = (repo: string) => repo.split('/')[1] ?? repo
const slot = (g: GroupKey) => {
  const i = GROUPS.findIndex((x) => x.key === g)
  return g === 'unknown' ? 'sb-other' : `sb-s${i + 1}`
}
const groupTitle = (g: GroupKey) => GROUPS.find((x) => x.key === g)!.title

export function StatusBoardPage(
  handle: Handle<{ b: Board | null; refreshing: boolean; error?: string }>,
) {
  return () => {
    const { b, refreshing, error } = handle.props
    return (
      <Shell title="Pipeline">
        <link rel="stylesheet" href={asset('statusboard.css')} />
        <div class="top">
          <a href="/">← reports</a>
          <a href="/decisions">decision round</a>
        </div>
        <h1>Pipeline</h1>
        <p class="lede">
          Every open issue and PR across the {b ? b.repos.length : ''} repositories the manager
          watches, by the factory's status labels, and each PR by the stage it's at. Read from
          GitHub at most every 10 minutes while this page is open
          {b
            ? `; last read ${new Date(b.collectedAt).toISOString().slice(0, 16).replace('T', ' ')} UTC`
            : ''}
          {refreshing ? ', reading again now' : ''}.
        </p>
        {error ? <p class="sb-err">The last read failed: {error}</p> : null}
        {!b ? <p class="sb-wait">Reading GitHub; reload in a minute or two.</p> : <Body b={b} />}
        <script type="module" src={asset('statusboard.js')}></script>
      </Shell>
    )
  }
}

function Body(handle: Handle<{ b: Board }>) {
  return () => {
    const b = handle.props.b
    const t = b.tiles
    return (
      <>
        <script type="application/json" id="sb-names" innerHTML={unsafeHTML(namesJson())} />
        <p class="sb-note">
          Click a tile, a bar, a segment or a cell to filter the tables below to those items.
        </p>
        <section class="sb-tiles" aria-label="Headline counts">
          <Tile
            tile="owner"
            n={t.owner}
            label="Waiting on you"
            note={`${t.ready} PRs ready for approval, plus issues needing a decision or input`}
          />
          <Tile
            tile="blocked"
            n={t.blocked}
            label="Blocked issues"
            note="on another issue, a PR, a release or someone outside"
          />
          <Tile
            tile="progress"
            n={t.progress}
            label="Issues in progress"
            note="a worker is on each"
          />
          <Tile
            tile="sponsor"
            n={t.sponsor}
            label="Waiting for a sponsor"
            note={
              PROJECT
                ? 'triaged; an assignee moves it to Ready to start'
                : 'triaged; an assignee puts status/ready on to start'
            }
          />
          <Tile
            tile="unknown"
            n={t.unknown}
            label="No status"
            note="open issues with no status label"
          />
        </section>

        <h2>Issues by status, per repository</h2>
        <Legend />
        <RepoBars b={b} />
        <details class="sb-data">
          <summary>The numbers</summary>
          <RepoTable b={b} />
        </details>

        <h2>Open PRs by stage</h2>
        <StageBars b={b} />

        <h2>How long issues have sat in their status</h2>
        <p class="sb-note">
          From when its status label last went on. Darker cells hold more issues.
        </p>
        <AgeTable b={b} />

        <h2>What to clear first</h2>
        <p class="sb-note">
          Each root blocks other issues and is blocked by nothing open. Below it, what it blocks,
          and what those block in turn. Sorted by how many items clearing it would free.
        </p>
        <TreeView tree={b.tree} />

        <h2>Blocked, and on what</h2>
        <BlockedTable items={b.issues.filter((i) => i.group === 'blocked')} />

        <h2 id="sb-items">Every open issue and PR, by status</h2>
        <div id="sb-filter" class="sb-filterbar" hidden>
          <span class="sb-filter-what"></span>
          <button type="button" class="sb-filter-clear">
            Clear the filter
          </button>
        </div>
        {[...STATUSES, 'tracking', 'unknown'].map((s) => (
          <Bucket
            status={s as Status}
            items={[...b.issues, ...b.prs].filter((x) => x.status === s)}
          />
        ))}
      </>
    )
  }
}

function Tile(handle: Handle<{ tile: TileKey; n: number; label: string; note: string }>) {
  return () => (
    <button
      type="button"
      class="sb-tile"
      data-filter={`tile=${handle.props.tile}`}
      aria-pressed="false"
      title={`Show only: ${handle.props.label}`}
    >
      <span class="sb-tile-n">{num(handle.props.n)}</span>
      <span class="sb-tile-l">{handle.props.label}</span>
      <span class="sb-tile-note">{handle.props.note}</span>
    </button>
  )
}

/** The names the filter bar uses to say what it shows. */
function namesJson(): string {
  return JSON.stringify({
    tile: {
      owner: 'waiting on you',
      blocked: 'blocked issues',
      progress: 'issues in progress',
      sponsor: 'waiting for a sponsor',
      unknown: 'issues with no status',
    },
    group: Object.fromEntries(GROUPS.map((g) => [g.key, g.title.toLowerCase()])),
    stage: STAGE_TITLE,
    status: STATUS_TITLE,
    age: Object.fromEntries(AGES.map((a) => [a.key, a.title])),
  }).replace(/</g, '\\u003c')
}

/** The data attributes the filter reads off an item's row. */
const rowAttrs = (x: Item) => ({
  'data-item': `${x.repo}#${x.number}`,
  'data-kind': x.kind,
  'data-repo': x.repo,
  'data-group': x.group,
  'data-status': x.status,
  'data-stage': x.stage ?? '',
  'data-age': x.kind === 'issue' ? ageOf(x.ageH) : '',
  'data-tiles': x.tiles.join(' '),
})

function Legend() {
  return () => (
    <ul class="sb-legend" aria-label="Status groups">
      {GROUPS.map((g) => (
        <li>
          <span class={`sb-swatch ${slot(g.key)}`} aria-hidden="true"></span>
          {g.title}
        </li>
      ))}
    </ul>
  )
}

// One horizontal stacked bar per repository: its issues, by group, with a
// 2px surface gap between segments and the total at the bar's end.
function RepoBars(handle: Handle<{ b: Board }>) {
  return () => {
    const rows = handle.props.b.byRepo
    const W = 880
    const L = 120
    const R = 44
    const rowH = 26
    const barH = 16
    const max = Math.max(1, ...rows.map((r) => r.total))
    const scale = (W - L - R) / max
    const H = rows.length * rowH + 4
    return (
      <div
        class="sb-chart"
        role="img"
        aria-label="Open issues per repository, stacked by status group"
      >
        <svg viewBox={`0 0 ${W} ${H}`} width="100%" preserveAspectRatio="xMinYMin meet">
          {rows.map((r, i) => {
            const y = i * rowH + (rowH - barH) / 2
            let x = L
            const segs = GROUPS.filter((g) => r.counts[g.key] > 0)
            return (
              <g>
                <text
                  class="sb-axis sb-click"
                  x={L - 8}
                  y={y + barH / 2 + 4}
                  text-anchor="end"
                  tabindex={0}
                  role="button"
                  aria-pressed="false"
                  data-filter={`kind=issue&repo=${r.repo}`}
                >
                  {shortRepo(r.repo)}
                </text>
                {segs.map((g, j) => {
                  const w = r.counts[g.key] * scale
                  const last = j === segs.length - 1
                  const draw = Math.max(1, w - (last ? 0 : 2))
                  const out = (
                    <rect
                      class={`sb-fill ${slot(g.key)}`}
                      x={x}
                      y={y}
                      width={draw}
                      height={barH}
                      rx={last ? 3 : 0}
                      tabindex={0}
                      role="button"
                      aria-pressed="false"
                      aria-label={`${shortRepo(r.repo)}, ${g.title}: ${r.counts[g.key]} issues. Filter to these.`}
                      data-filter={`kind=issue&repo=${r.repo}&group=${g.key}`}
                      data-tip={`${shortRepo(r.repo)} · ${g.title}: ${num(r.counts[g.key])}`}
                    />
                  )
                  x += w
                  return out
                })}
                <text class="sb-val" x={x + 6} y={y + barH / 2 + 4}>
                  {num(r.total)}
                </text>
              </g>
            )
          })}
        </svg>
      </div>
    )
  }
}

function RepoTable(handle: Handle<{ b: Board }>) {
  return () => (
    <div class="sb-scroll">
      <table class="sb-table">
        <thead>
          <tr>
            <th>Repository</th>
            {GROUPS.map((g) => (
              <th class="n">{g.title}</th>
            ))}
            <th class="n">Total</th>
          </tr>
        </thead>
        <tbody>
          {handle.props.b.byRepo.map((r) => (
            <tr>
              <td>{shortRepo(r.repo)}</td>
              {GROUPS.map((g) => (
                <td class="n">{r.counts[g.key] || ''}</td>
              ))}
              <td class="n">{r.total}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

// One series, so one colour and no legend: the title names it, and each bar
// carries its count.
function StageBars(handle: Handle<{ b: Board }>) {
  return () => {
    const rows = handle.props.b.stages
    const W = 880
    const L = 260
    const R = 44
    const rowH = 24
    const barH = 14
    const max = Math.max(1, ...rows.map((r) => r.count))
    const scale = (W - L - R) / max
    const H = rows.length * rowH + 4
    return (
      <div class="sb-chart" role="img" aria-label="Open PRs by stage">
        <svg viewBox={`0 0 ${W} ${H}`} width="100%" preserveAspectRatio="xMinYMin meet">
          {rows.map((r, i) => {
            const y = i * rowH + (rowH - barH) / 2
            const w = r.count * scale
            return (
              <g>
                <text class="sb-axis" x={L - 8} y={y + barH / 2 + 4} text-anchor="end">
                  {STAGE_TITLE[r.stage]}
                </text>
                {r.count > 0 ? (
                  <rect
                    class="sb-fill sb-s1"
                    x={L}
                    y={y}
                    width={Math.max(2, w)}
                    height={barH}
                    rx={3}
                    tabindex={0}
                    role="button"
                    aria-pressed="false"
                    aria-label={`${STAGE_TITLE[r.stage]}: ${r.count} PRs. Filter to these.`}
                    data-filter={`kind=pr&stage=${r.stage}`}
                    data-tip={`${STAGE_TITLE[r.stage]}: ${num(r.count)}`}
                  />
                ) : (
                  <line class="sb-base" x1={L} x2={L} y1={y} y2={y + barH} />
                )}
                <text class="sb-val" x={L + w + 6} y={y + barH / 2 + 4}>
                  {num(r.count)}
                </text>
              </g>
            )
          })}
        </svg>
      </div>
    )
  }
}

// A count table shaded on one hue: more issues, a stronger tint. The number
// is always printed, so the shade only reinforces it.
function AgeTable(handle: Handle<{ b: Board }>) {
  return () => {
    const rows = handle.props.b.ages.filter((r) => r.total > 0)
    const max = Math.max(1, ...rows.flatMap((r) => AGES.map((a) => r.counts[a.key])))
    return (
      <div class="sb-scroll">
        <table class="sb-table sb-heat">
          <thead>
            <tr>
              <th>Status</th>
              {AGES.map((a) => (
                <th class="n">{a.title}</th>
              ))}
              <th class="n">Total</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr>
                <td>
                  <span class={`sb-swatch ${slot(r.group)}`} aria-hidden="true"></span>
                  {groupTitle(r.group)}
                </td>
                {AGES.map((a) => {
                  const n = r.counts[a.key]
                  const pct = n ? Math.round(12 + (n / max) * 58) : 0
                  return (
                    <td
                      class={n ? 'n sb-click' : 'n'}
                      style={n ? `--sb-heat:${pct}%` : undefined}
                      data-heat={n ? '1' : undefined}
                      tabindex={n ? 0 : undefined}
                      role={n ? 'button' : undefined}
                      aria-pressed={n ? 'false' : undefined}
                      data-filter={n ? `kind=issue&group=${r.group}&age=${a.key}` : undefined}
                      title={n ? `Show these ${n}` : undefined}
                    >
                      {n || ''}
                    </td>
                  )
                })}
                <td class="n">{r.total}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )
  }
}

function ItemLink(handle: Handle<{ x: Item }>) {
  return () => {
    const x = handle.props.x
    return (
      <a href={x.href} title={`${x.repo}#${x.number} on the dashboard`}>
        {shortRepo(x.repo)}#{x.number}
      </a>
    )
  }
}

function BlockedTable(handle: Handle<{ items: Item[] }>) {
  return () => {
    const items = [...handle.props.items].sort((a, b) => b.ageH - a.ageH)
    if (items.length === 0) return <p class="sb-note">Nothing is blocked.</p>
    return (
      <div class="sb-scroll">
        <table class="sb-table">
          <thead>
            <tr>
              <th>Issue</th>
              <th>Title</th>
              <th>Waits on</th>
              <th class="n">Blocked for</th>
            </tr>
          </thead>
          <tbody>
            {items.map((x) => (
              <tr {...rowAttrs(x)}>
                <td>
                  <ItemLink x={x} />
                </td>
                <td>
                  <a href={x.url}>{x.title}</a>
                </td>
                <td>
                  {x.status === 'waiting-external'
                    ? 'someone outside'
                    : x.blockers?.length
                      ? x.blockers.join(', ')
                      : '(its comment names nothing)'}
                </td>
                <td class="n">{age(x.ageH)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )
  }
}

function Bucket(handle: Handle<{ status: Status; items: Item[] }>) {
  return () => {
    const { status, items } = handle.props
    if (items.length === 0) return null
    const sorted = [...items].sort((a, b) => b.ageH - a.ageH)
    const issues = items.filter((x) => x.kind === 'issue').length
    return (
      <details class="sb-bucket" data-k={`grp:pipeline:${status}`}>
        <summary>
          {STATUS_TITLE[status]}{' '}
          <span class="sb-count">
            {issues} issues, {items.length - issues} PRs
          </span>
        </summary>
        <div class="sb-scroll">
          <table class="sb-table">
            <thead>
              <tr>
                <th>Item</th>
                <th>Title</th>
                <th>Stage</th>
                <th>Assignee</th>
                <th class="n">Age</th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((x) => (
                <tr {...rowAttrs(x)}>
                  <td>
                    {x.kind === 'pr' ? 'PR ' : ''}
                    <ItemLink x={x} />
                  </td>
                  <td>
                    <a href={x.url}>{x.title}</a>
                  </td>
                  <td>{x.stage ? STAGE_TITLE[x.stage] : ''}</td>
                  <td>{x.assignees.join(', ')}</td>
                  <td class="n">{age(x.ageH)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    )
  }
}

// The reverse blocking tree (app/statusboard.ts, buildTree): roots first,
// what each blocks nested under it. A node already shown on the way down
// (a cycle, or a second parent) isn't expanded again.
function TreeView(handle: Handle<{ tree: Tree }>) {
  return () => {
    const t = handle.props.tree
    return (
      <div class="sb-tree">
        {t.roots.length === 0 ? <p class="sb-note">Nothing blocks anything.</p> : null}
        <ul class="sb-tree-roots">
          {t.roots.map((n) => (
            <li>
              <Node n={n} depth={0} />
            </li>
          ))}
        </ul>
        {t.cycles.length ? (
          <>
            <h3>Blocking each other, with no root</h3>
            <p class="sb-note">
              These only block each other, in a cycle. One of them is stale: read their blocking
              comments.
            </p>
            <ul class="sb-tree-roots">
              {t.cycles.map((n) => (
                <li>
                  <Node n={n} depth={0} />
                </li>
              ))}
            </ul>
          </>
        ) : null}
        <p class="sb-note">
          {t.unrelated} open issues aren't in any blocking relation.
          {t.unnamed.length
            ? ` ${t.unnamed.length} blocked issues name nothing they wait on: ${t.unnamed
                .map((i) => `${shortRepo(i.repo)}#${i.number}`)
                .join(', ')}.`
            : ''}
        </p>
      </div>
    )
  }
}

function Node(handle: Handle<{ n: TreeNode; depth: number }>) {
  return () => {
    const { n, depth } = handle.props
    const ref = `${shortRepo(n.repo)}#${n.number}`
    const head = (
      <span class={`sb-node sb-node-${n.state}`}>
        {n.href ? <a href={n.href}>{ref}</a> : <span>{ref}</span>}
        {n.title ? <span class="sb-node-title"> {n.title}</span> : null}
        {n.state === 'closed' ? (
          <span class="sb-badge sb-badge-stale">closed: a stale block</span>
        ) : null}
        {n.state === 'outside' ? <span class="sb-badge">not a watched repository</span> : null}
        {n.status && n.state === 'open' ? (
          <span class="sb-badge">{STATUS_TITLE[n.status]}</span>
        ) : null}
        {n.prs.map((p) => (
          <a class="sb-badge sb-badge-pr" href={p.href}>
            PR #{p.number}
          </a>
        ))}
        {n.repeat ? <span class="sb-node-repeat"> (shown above)</span> : null}
        {n.unblocks && !n.repeat ? (
          <span class="sb-unblocks">
            frees {n.unblocks} item{n.unblocks === 1 ? '' : 's'}
          </span>
        ) : null}
      </span>
    )
    if (!n.children.length || n.repeat) return head
    return (
      <details open={depth < 1}>
        <summary>{head}</summary>
        <ul>
          {n.children.map((c) => (
            <li>
              <Node n={c} depth={depth + 1} />
            </li>
          ))}
        </ul>
      </details>
    )
  }
}
