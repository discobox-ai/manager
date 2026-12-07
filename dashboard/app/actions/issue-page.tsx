import type { Handle } from 'remix/component'

import {
  isAnswered,
  issueHref,
  issueKey,
  issueNeeds,
  issueNeedsAnalysis,
  issueVersion,
  priorityRank,
  type Report,
  type WaitingIssue,
} from '../data.ts'
import { isIssueSnoozed } from '../snooze.ts'
import { asset, Avatar, Card, day, Event, Inline, PrRail, Shell } from './report-page.tsx'

// An issue waiting on the owner: what's asked, why, and the whole thread.
export function IssuePage(
  handle: Handle<{
    issue: WaitingIssue
    reports: Report[]
    issues: WaitingIssue[]
    analysing?: boolean
    failed?: string
  }>,
) {
  return () => {
    const i = handle.props.issue
    const a = i.analysis
    const ctx = { repo: i.repo, sha: 'main' }
    const snoozed = isIssueSnoozed(i)
    const thread = [
      ...i.comments.map((c) => ({
        at: c.createdAt,
        c,
        ev: null as WaitingIssue['timeline'][number] | null,
      })),
      ...i.timeline.map((ev) => ({
        at: ev.at,
        c: null as WaitingIssue['comments'][number] | null,
        ev,
      })),
    ].sort((x, y) => x.at.localeCompare(y.at))
    return (
      <Shell
        title={`${i.repo.split('/')[1]}#${i.number} ${i.title}`}
        bare
        live={issueKey(i.repo, i.number)}
        version={issueVersion(i)}
      >
        <div class="tri">
          <PrRail
            reports={handle.props.reports}
            issues={handle.props.issues}
            currentIssue={i}
            toc={[]}
          />
          <aside class="col left" data-region="issue"></aside>
          <div class="wrap mid" data-region="mid">
            <div class="top">
              <a href="/">← reports</a>
              <a href={i.url}>
                {i.repo}#{i.number}
              </a>
              <span class="state issue">issue</span>
              {issueNeeds(i).map((n) => (
                <span class={`nd nd-${n}`}>needs {n}</span>
              ))}
              <span class="by">
                <Avatar login={i.author} title={`filed by ${i.author}`} />
                {i.author}
              </span>
              <span>{i.comments.length} comments</span>
            </div>
            <h1>{i.title}</h1>
            {a?.quip ? <div class="quip">{a.quip}</div> : null}
            <div class="act">
              <div class="snz" data-snooze={`${issueHref(i)}/snooze`}>
                {snoozed ? (
                  <>
                    <span class="snz-on">☾ snoozed · back when it changes</span>
                    <button type="button" class="glink" data-snz="off">
                      unsnooze
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    class="gbtn"
                    data-snz="on"
                    title="Set this issue aside until something happens on it: a comment, a label, an edit…"
                  >
                    snooze
                  </button>
                )}
              </div>
              <div
                class="gh"
                id="gh"
                data-kind="issue"
                data-repo={i.repo}
                data-number={String(i.number)}
                data-head=""
                data-approved-by=""
              ></div>
            </div>
            <script src={asset('actions.js')} defer></script>
            <script src={asset('decisions.js')} defer></script>
            {!a && handle.props.failed ? (
              <p class="pending failed">
                The summary failed: {handle.props.failed}. It is tried again in 30 minutes, or when
                the issue changes.
              </p>
            ) : !a ? (
              <p class="pending">
                <span class="spin"></span>Summarizing this issue… the page fills in by itself in a
                few seconds.
              </p>
            ) : (
              <>
                {handle.props.failed ? (
                  <div class="pending small failed">
                    Updating the summary failed: {handle.props.failed}
                  </div>
                ) : null}
                {handle.props.analysing ? (
                  <div class="pending small">
                    <span class="spin"></span>Updating the summary for the latest changes…
                  </div>
                ) : null}
                {a.decision ? <DecisionCard issue={i} /> : a.input ? <InputCard issue={i} /> : null}
                <dl class="brief" hidden={!!a.decision || !!a.input}>
                  {(a.summary ?? []).map((x) => (
                    <>
                      <dt>{x.label}</dt>
                      <dd>
                        <Inline text={x.text} />
                      </dd>
                    </>
                  ))}
                </dl>
                {a.background ? (
                  <section>
                    <h2>Background</h2>
                    <p class="bg">
                      <Inline text={a.background} />
                    </p>
                  </section>
                ) : null}
              </>
            )}
            <section>
              <h2>The thread</h2>
              <div class="timeline">
                <Card
                  author={i.author}
                  at={i.createdAt}
                  verb="opened"
                  body={i.body}
                  ctx={ctx}
                  first
                />
                {thread.map(({ c, ev }) =>
                  c ? (
                    <Card author={c.author} at={c.createdAt} body={c.body} ctx={ctx} />
                  ) : (
                    <Event ev={ev!} repo={i.repo} />
                  ),
                )}
              </div>
            </section>
            <footer>
              {a?.meta?.provider ? `${a.meta.provider} · ` : ''}
              {a?.meta?.model ? `${a.meta.model} · ` : ''}
              {typeof a?.meta?.costUsd === 'number' ? `$${a.meta.costUsd.toFixed(2)} · ` : ''}
              issue updated {day(i.updatedAt)}
            </footer>
          </div>
          <aside class="col right" data-region="pr"></aside>
        </div>
      </Shell>
    )
  }
}

const PRIORITY_NAMES = ['critical', 'high', 'medium', 'low']

// One decision: the question, its context, 3–4 options (the recommended one
// first and marked), a note, and send. Driven by public/decisions.js.
export function DecisionCard(handle: Handle<{ issue: WaitingIssue; showTitle?: boolean }>) {
  return () => {
    const i = handle.props.issue
    const d = i.analysis?.decision
    const answered = isAnswered(i)
    const prio = priorityRank(i.labels.map((l) => l.name))
    const analysisMark = issueNeedsAnalysis(i) ? i.updatedAt : undefined
    if (!d)
      return (
        <section
          class="dec pending-dec"
          data-analysis-mark={analysisMark}
          data-dec={issueKey(i.repo, i.number)}
          data-repo={i.repo}
          data-number={String(i.number)}
          data-short={i.repo.split('/')[1]}
        >
          <div class="dec-h">
            <a href={issueHref(i)}>
              {i.repo.split('/')[1]}#{i.number}
            </a>
            <span>{i.title}</span>
          </div>
          <p class="pending">
            <span class="spin"></span>Writing the options… this fills in by itself.
          </p>
        </section>
      )
    const order = d.options.map((o, k) => ({ o, k, rec: k === d.recommended }))
    return (
      <section
        class={`dec${answered ? ' answered' : ''}`}
        data-analysis-mark={analysisMark}
        data-dec={issueKey(i.repo, i.number)}
        data-repo={i.repo}
        data-number={String(i.number)}
        data-short={i.repo.split('/')[1]}
        data-rec={String(d.recommended)}
      >
        <div class="dec-h">
          <a href={issueHref(i)}>
            {i.repo.split('/')[1]}#{i.number}
          </a>
          {prio < 4 ? <span class={`prio p${prio}`}>{PRIORITY_NAMES[prio]}</span> : null}
          {handle.props.showTitle ? <span class="dec-t">{i.title}</span> : null}
          {answered ? <span class="dec-done">✓ answered</span> : null}
        </div>
        <h3>{d.question}</h3>
        <p class="dec-ctx">
          <Inline text={d.context} />
        </p>
        <div class="dec-opts" role="radiogroup">
          {order.map(({ o, k, rec }, n) => (
            <button
              type="button"
              class="dec-opt"
              data-opt={String(k)}
              role="radio"
              aria-checked="false"
            >
              <span class="dec-n">{n + 1}</span>
              <span class="dec-b">
                <b>
                  {o.title}
                  {rec ? <em title={d.why ?? ''}>recommended</em> : null}
                </b>
                <span>
                  <Inline text={o.detail} />
                </span>
              </span>
            </button>
          ))}
        </div>
        <label class="dec-note">
          <span>Note</span>
          <textarea
            rows={2}
            placeholder="Optional: a note, or a different answer in your own words"
          ></textarea>
        </label>
        <div class="dec-foot">
          <button type="button" class="gbtn primary" data-dec-send>
            send
          </button>
          <span class="gmsg"></span>
        </div>
      </section>
    )
  }
}

// Every issue waiting on a decision, one card each.
export function DecisionsPage(handle: Handle<{ issues: WaitingIssue[] }>) {
  return () => {
    const prio = (i: WaitingIssue) => priorityRank(i.labels.map((l) => l.name))
    const order = (xs: WaitingIssue[]) =>
      [...xs].sort((a, b) => Number(isAnswered(a)) - Number(isAnswered(b)) || prio(a) - prio(b))
    const decisions = order(handle.props.issues.filter((i) => issueNeeds(i).includes('decision')))
    const inputs = order(
      handle.props.issues.filter(
        (i) => issueNeeds(i).includes('input') && !issueNeeds(i).includes('decision'),
      ),
    )
    const all = [...decisions, ...inputs]
    const done = all.filter(isAnswered).length
    return (
      <Shell title="Decision round">
        <div class="top">
          <a href="/">← reports</a>
        </div>
        <h1>Decision round</h1>
        <p class="lede">
          Everything waiting on an answer from you. Decisions: the first option is the
          recommendation; pick one, add a note if you like, and send. Input: start from a drafted
          reply or write your own, and send. Each goes on its issue as your comment, for the manager
          to act on.
        </p>
        <div class="dec-bar">
          <b>
            {done} / {all.length}
          </b>
          <span class="dec-prog">
            <i style={`width:${all.length ? Math.round((done / all.length) * 100) : 0}%`}></i>
          </span>
          <label>
            <input type="checkbox" id="dec-unanswered" /> unanswered only
          </label>
        </div>
        <h2 class="round-h">
          Decisions <span>{decisions.length}</span>
        </h2>
        <div>
          {decisions.map((i) => (
            <DecisionCard issue={i} showTitle />
          ))}
        </div>
        <h2 class="round-h">
          Input asked for <span>{inputs.length}</span>
        </h2>
        <div>
          {inputs.map((i) => (
            <InputCard issue={i} showTitle />
          ))}
        </div>
        <script src={asset('decisions.js')} defer></script>
      </Shell>
    )
  }
}

// One request for input: the question, its context, what's asked for, and
// drafted replies (the likeliest first, a holding reply last). Clicking a
// draft puts it in the reply box to edit; send posts the box's text.
export function InputCard(handle: Handle<{ issue: WaitingIssue; showTitle?: boolean }>) {
  return () => {
    const i = handle.props.issue
    const q = i.analysis?.input
    const answered = isAnswered(i)
    const prio = priorityRank(i.labels.map((l) => l.name))
    const attrs = {
      'data-dec': issueKey(i.repo, i.number),
      'data-repo': i.repo,
      'data-number': String(i.number),
      'data-short': i.repo.split('/')[1],
      'data-kind': 'input',
      'data-analysis-mark': issueNeedsAnalysis(i) ? i.updatedAt : undefined,
    }
    if (!q)
      return (
        <section class="dec inp pending-dec" {...attrs}>
          <div class="dec-h">
            <a href={issueHref(i)}>
              {i.repo.split('/')[1]}#{i.number}
            </a>
            <span>{i.title}</span>
          </div>
          <p class="pending">
            <span class="spin"></span>Drafting replies… this fills in by itself.
          </p>
        </section>
      )
    return (
      <section class={`dec inp${answered ? ' answered' : ''}`} {...attrs}>
        <div class="dec-h">
          <a href={issueHref(i)}>
            {i.repo.split('/')[1]}#{i.number}
          </a>
          {prio < 4 ? <span class={`prio p${prio}`}>{PRIORITY_NAMES[prio]}</span> : null}
          {handle.props.showTitle ? <span class="dec-t">{i.title}</span> : null}
          {answered ? <span class="dec-done">✓ answered</span> : null}
        </div>
        <h3>{q.question}</h3>
        <p class="dec-ctx">
          <Inline text={q.context} />
        </p>
        {q.asks.length ? (
          <ul class="inp-asks">
            {q.asks.map((a) => (
              <li>
                <Inline text={a} />
              </li>
            ))}
          </ul>
        ) : null}
        <div class="inp-drafts">
          {q.drafts.map((d, k) => (
            <button type="button" class="inp-draft" data-reply={d.reply} title={d.reply}>
              {k === 0 ? '★ ' : ''}
              {d.title}
            </button>
          ))}
        </div>
        <label class="dec-note">
          <span>Reply</span>
          <textarea
            rows={4}
            placeholder="Pick a draft above to start from it, or write your reply"
          ></textarea>
        </label>
        <div class="dec-foot">
          <button type="button" class="gbtn primary" data-dec-send>
            send
          </button>
          <span class="gmsg"></span>
        </div>
      </section>
    )
  }
}
