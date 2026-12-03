// The AI's replies, checked: the pipeline refuses to write one that doesn't
// have the shape the pages read (so the job fails and backs off), and the
// app treats a stored one that doesn't the same as a missing one. Fields the
// pages can do without are defaulted; ones they can't make it unusable.

const isObj = (x: unknown): x is Record<string, any> =>
  typeof x === 'object' && x !== null && !Array.isArray(x)
const str = (x: unknown): string | undefined => (typeof x === 'string' ? x : undefined)
const strs = (x: unknown): string[] =>
  Array.isArray(x) ? x.filter((s) => typeof s === 'string') : []
const labelled = (x: unknown) =>
  Array.isArray(x)
    ? x
        .filter((s) => isObj(s) && str(s.label) && str(s.text))
        .map((s) => ({ label: s.label, text: s.text }))
    : null

// A PR report's analysis, or null when its summary is missing.
export function checkReport(x: unknown): Record<string, any> | null {
  if (!isObj(x)) return null
  const summary = str(x.summary) ?? labelled(x.summary)
  if (!summary || (Array.isArray(summary) && !summary.length)) return null
  const files = Array.isArray(x.files)
    ? x.files
        .filter(
          (f: any) => isObj(f) && str(f.path) && (f.role === 'key' || f.role === 'mechanical'),
        )
        .map((f: any) => ({ path: f.path, role: f.role, why: str(f.why) ?? '' }))
    : []
  const signatureNotes = Array.isArray(x.signatureNotes)
    ? x.signatureNotes
        .filter((n: any) => isObj(n) && str(n.key) && str(n.note))
        .map((n: any) => ({ key: n.key, note: n.note }))
    : []
  const adr = isObj(x.adr)
    ? {
        status: str(x.adr.status) ?? '',
        annotations: Array.isArray(x.adr.annotations)
          ? x.adr.annotations
              .filter((a: any) => isObj(a) && str(a.quote) && str(a.note))
              .map((a: any) => ({ quote: a.quote, kind: str(a.kind) ?? 'note', note: a.note }))
          : [],
      }
    : undefined
  return {
    ...x,
    quip: str(x.quip),
    background: str(x.background),
    headline: str(x.headline) ?? '',
    summary,
    files,
    signatureNotes,
    adr,
    meta: isObj(x.meta) ? x.meta : {},
  }
}

// An issue's analysis, or null when its summary is missing. A decision or
// input card that doesn't hold together is dropped (the issue then shows no
// card and is analysed again), never half shown.
export function checkIssue(x: unknown): Record<string, any> | null {
  if (!isObj(x)) return null
  const summary = labelled(x.summary)
  if (!summary?.length) return null
  let decision: Record<string, any> | undefined
  if (isObj(x.decision)) {
    const d = x.decision
    const options = Array.isArray(d.options)
      ? d.options
          .filter((o: any) => isObj(o) && str(o.title) && str(o.detail))
          .map((o: any) => ({ title: o.title, detail: o.detail }))
      : []
    const recommended =
      Number.isInteger(d.recommended) && d.recommended >= 0 && d.recommended < options.length
        ? d.recommended
        : 0
    if (str(d.question) && options.length >= 2)
      decision = {
        question: d.question,
        context: str(d.context) ?? '',
        options,
        recommended,
        why: str(d.why),
      }
  }
  let input: Record<string, any> | undefined
  if (isObj(x.input)) {
    const i = x.input
    const drafts = Array.isArray(i.drafts)
      ? i.drafts
          .filter((d: any) => isObj(d) && str(d.title) && str(d.reply))
          .map((d: any) => ({ title: d.title, reply: d.reply }))
      : []
    if (str(i.question) && drafts.length)
      input = { question: i.question, context: str(i.context) ?? '', asks: strs(i.asks), drafts }
  }
  return {
    ...x,
    quip: str(x.quip),
    background: str(x.background),
    summary,
    decision,
    input,
    meta: isObj(x.meta) ? x.meta : {},
  }
}
