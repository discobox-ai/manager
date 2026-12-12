// The pipeline page: every open issue and PR across the repositories in
// manager.yaml, by the factory's status labels and, for a PR, its stage
// (app/statusboard.ts). Charts are SVG drawn here, with no chart library:
// nothing from a CDN runs on a page that holds the owner's token. Colours
// are the dataviz reference palette's categorical slots in fixed order,
// "no status" the neutral; every chart has its numbers in a table too.
// public/statusboard.js adds the hover tooltips.
import type { Handle } from 'remix/component'

import {
  AGES,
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
        <script src={asset('statusboard.js')} defer></script>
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
        <section class="sb-tiles" aria-label="Headline counts">
          <Tile
            n={t.owner}
            label="Waiting on you"
            note={`${t.ready} PRs ready for approval, plus issues needing a decision or input`}
          />
          <Tile
            n={t.blocked}
            label="Blocked issues"
            note="on another issue, a PR, a release or someone outside"
          />
          <Tile n={t.progress} label="Issues in progress" note="a worker is on each" />
          <Tile
            n={t.sponsor}
            label="Waiting for a sponsor"
            note="triaged; an assignee puts status/ready on to start"
          />
          <Tile n={t.unknown} label="No status" note="open issues with no status label" />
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

        <h2>Blocked, and on what</h2>
        <BlockedTable items={b.issues.filter((i) => i.group === 'blocked')} />

        <h2>Every open issue and PR, by status</h2>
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

function Tile(handle: Handle<{ n: number; label: string; note: string }>) {
  return () => (
    <div class="sb-tile">
      <div class="sb-tile-n">{num(handle.props.n)}</div>
      <div class="sb-tile-l">{handle.props.label}</div>
      <div class="sb-tile-note">{handle.props.note}</div>
    </div>
  )
}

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
                <text class="sb-axis" x={L - 8} y={y + barH / 2 + 4} text-anchor="end">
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
                      class="n"
                      style={n ? `--sb-heat:${pct}%` : undefined}
                      data-heat={n ? '1' : undefined}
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
              <tr>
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
                <tr>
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
