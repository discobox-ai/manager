import type { Handle } from 'remix/component'
import { unsafeHTML } from 'remix/component'

import {
  fileAnchor,
  mergeScoreOf,
  orderedFiles,
  reviewGuideOf,
  suggestedFiles,
  prHref,
  prKey,
  reportVersion,
  type FileEntry,
  type Report,
} from '../data.ts'
import { fileDiff } from '../filediff.ts'
import { Shell } from './report-page.tsx'
import { Chunks } from './rows.tsx'

const LABEL: Record<string, string> = {
  code: 'code',
  tests: 'tests',
  docs: 'docs',
  skills: 'skills',
  'ci-build': 'ci / build',
}

export function DiffPage(handle: Handle<{ report: Report }>) {
  return () => {
    const r = handle.props.report
    const all = orderedFiles(r)
    // The PR review's suggested files lead, in its order; the ones it says
    // need no look are dimmed (worker-skills/pr-review §7).
    const ms = mergeScoreOf(r)
    const guide = ms
      ? reviewGuideOf(
          ms,
          all.map((f) => f.path),
        )
      : null
    const look = guide ? suggestedFiles(guide) : []
    const skip = new Set(guide?.skip ?? [])
    const files = [
      ...look.flatMap((p) => all.filter((f) => f.path === p)),
      ...all.filter((f) => !look.includes(f.path)),
    ]
    const groupOf = (f: FileEntry) =>
      look.includes(f.path)
        ? 'suggested for review'
        : f.bucket === 'code'
          ? f.role === 'mechanical'
            ? 'mechanical'
            : 'code'
          : LABEL[f.bucket]
    const cls = (f: FileEntry) =>
      [
        f.role === 'mechanical' ? 'mech' : '',
        look.includes(f.path) ? 'sug' : '',
        skip.has(f.path) ? 'skip' : '',
      ]
        .filter(Boolean)
        .join(' ')
    return (
      <Shell
        title={`Diff · ${'#' + r.number}`}
        wide
        live={prKey(r.repo, r.number)}
        version={reportVersion(r)}
      >
        <div class="dlayout">
          <aside class="dnav">
            <a class="back" href={prHref(r)}>
              ← {`#${r.number}`}
            </a>
            {files.map((f, i) => (
              <>
                {i === 0 || groupOf(files[i - 1]) !== groupOf(f) ? (
                  <div class="dgrp">{groupOf(f)}</div>
                ) : null}
                <a href={`#${fileAnchor(f.path)}`} class={cls(f)}>
                  {f.path.split('/').pop()}
                  <span class="n">
                    <span class="plus">+{f.additions}</span>{' '}
                    <span class="minus">−{f.deletions}</span>
                  </span>
                </a>
              </>
            ))}
          </aside>
          <main>
            {files.map((f) => (
              <FileDiff f={f} />
            ))}
          </main>
        </div>
      </Shell>
    )
  }
}

function FileDiff(handle: Handle<{ f: FileEntry }>) {
  return () => {
    const f = handle.props.f
    const has = f.baseContent != null || f.headContent != null
    const chunks = has ? fileDiff(f.path, f.baseContent ?? null, f.headContent ?? null) : []
    return (
      <section class="dfile" id={fileAnchor(f.path)}>
        <div class="dfh">
          <span>
            <span class="dir">{f.path.slice(0, f.path.lastIndexOf('/') + 1)}</span>
            <b>{f.path.split('/').pop()}</b>
            {f.status === 'added' ? (
              <span class="plus"> new</span>
            ) : f.status === 'removed' ? (
              <span class="minus"> deleted</span>
            ) : null}
          </span>
          <span>
            {f.why ? <span class="why">{f.why}</span> : null}
            <span class="plus">+{f.additions}</span> <span class="minus">−{f.deletions}</span>
          </span>
        </div>
        {has ? (
          <Chunks chunks={chunks} path={f.path} />
        ) : (
          <div class="none dbody">binary or too large to show</div>
        )}
      </section>
    )
  }
}
