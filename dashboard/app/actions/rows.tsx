import type { Handle } from 'remix/component'
import { unsafeHTML } from 'remix/component'

import type { Chunk, Row } from '../filediff.ts'
import { hunkKey, isReviewed } from '../reviewed.ts'

export function Rows(handle: Handle<{ rows: Row[] }>) {
  return () => (
    <>
      {handle.props.rows.map((r) => (
        <div class={`dl ${r.t}`}>
          <span class="no">{r.o ?? ''}</span>
          <span class="no">{r.n ?? ''}</span>
          <span class="mk">{r.t === 'add' ? '+' : r.t === 'del' ? '−' : ''}</span>
          <span class="src" innerHTML={unsafeHTML(r.html || ' ')} />
        </div>
      ))}
    </>
  )
}

// Changed rows with context; unchanged stretches fold behind a click. Each
// change hunk (rows between folds) carries a "reviewed" toggle, keyed to its
// content.
export function Chunks(handle: Handle<{ chunks: Chunk[]; path: string }>) {
  return () => (
    <div class="dbody">
      {handle.props.chunks.map((c) => {
        if (c.fold)
          return (
            <details class="fold">
              <summary>⋯ {c.rows.length} unchanged lines</summary>
              <Rows rows={c.rows} />
            </details>
          )
        if (!c.rows.some((r) => r.t !== 'ctx')) return <Rows rows={c.rows} />
        const key = hunkKey(handle.props.path, c.rows)
        const on = isReviewed(key)
        return (
          <div class={`hunk${on ? ' hrv' : ''}`} data-hk={key}>
            <button
              type="button"
              class="rv-h"
              data-rv={key}
              aria-pressed={on ? 'true' : 'false'}
              title="mark this hunk reviewed (it resets if its lines change)"
            >
              {on ? '✓ reviewed' : 'reviewed'}
            </button>
            <Rows rows={c.rows} />
          </div>
        )
      })}
    </div>
  )
}
