// An issue's or PR's status, wherever it lives: the status/* labels, or the
// Status field of the org-wide Factory project (owner, 2026-12-16: "Org
// wide, one-to-one, those labels are fine, turn off all automations and let
// the factory do it, a new one"). manager.yaml `github.project` picks:
//
//   labels   no project, or statusWrite false: the labels, as before.
//   dual     statusWrite true: the labels are the truth; every status label
//            change also sets the project's Status (adding the item first).
//   project  statusSource project: status is read from the project and
//            written only there; no status label is written.
//
// Rules read status through statusesOf and hasStatus, never the labels.
// They still say a status change as a `label` action with status/* labels
// (the vocabulary docs/labels.md uses); routeStatus turns those into
// `setStatus` actions for the project, per mode. docs/labels.md, Status in
// the Factory project.
import type { Config } from './config.ts'
import type { LabelEvent, StatusEvent } from './github.ts'
import type { Action, LabelTarget } from './plan.ts'

/** Each status label and the Factory project's Status option it is: one to one. */
export const PROJECT_STATUS: Readonly<Record<string, string>> = {
  'status/triaged': 'Triaged',
  'status/ready': 'Ready',
  'status/in-progress': 'In progress',
  'status/in-review': 'In review',
  'status/needs-input': 'Needs input',
  'status/needs-decision': 'Needs decision',
  'status/waiting-external': 'Waiting external',
  'status/blocked': 'Blocked',
  'status/paused': 'Paused',
}

/** No status label: new, for triage. */
export const NEW = 'New'
/** Closed or merged. */
export const DONE = 'Done'

/**
 * The one Status an item with more than one status label shows, most telling
 * first. Only a PR has two today: paused on its own beside its issue's copy
 * (pr-status), or in review beside a mirrored wait.
 */
export const PRECEDENCE: readonly string[] = [
  'status/paused',
  'status/blocked',
  'status/needs-decision',
  'status/needs-input',
  'status/waiting-external',
  'status/in-review',
  'status/in-progress',
  'status/ready',
  'status/triaged',
]

export type Mode = 'labels' | 'dual' | 'project'

export function statusMode(c: Pick<Config, 'github'>): Mode {
  const p = c.github.project
  if (!p) return 'labels'
  if (p.statusSource === 'project') return 'project'
  return p.statusWrite ? 'dual' : 'labels'
}

/** Where status is read from. */
export const statusSource = (c: Pick<Config, 'github'>): 'labels' | 'project' =>
  statusMode(c) === 'project' ? 'project' : 'labels'

/** What a GitHub read must fetch from the project: nothing, the items, or the items and their Status changes. */
export function projectRead(
  c: Pick<Config, 'github'>,
): { owner: string; number: number; events: boolean; cutoverAt?: string } | undefined {
  const p = c.github.project
  const mode = statusMode(c)
  if (!p || mode === 'labels') return undefined
  return {
    owner: p.owner,
    number: p.number,
    events: mode === 'project',
    ...(p.cutoverAt ? { cutoverAt: p.cutoverAt } : {}),
  }
}

const isStatus = (l: string): boolean => l.startsWith('status/')

/** An issue or PR as status reads it. */
export type StatusItem = {
  labels: string[]
  /** Its Status in the project; '' when it's in the project with none. */
  projectStatus?: string
  /** Its item in the project; undefined: not in the project (or not read). */
  projectItemId?: string
  /** Its node id, set only when its project fields were read. */
  nodeId?: string
}

/** The status label a project Status is; undefined for New, Done, none or one not in PROJECT_STATUS. */
export const labelOfStatus = (name: string | undefined): string | undefined =>
  Object.entries(PROJECT_STATUS).find(([, v]) => v === name)?.[0]

/**
 * The item's status, as status/* labels: its labels, or with the project as
 * the source, the one label its Status is (none for New or Done). With the
 * project as the source, status labels are never read (co-owner, 2026-12-19:
 * "We should ignore labels in project mode and triage based on the status",
 * then "A"): an item read from the project but not on it yet is New, and
 * project-sync adds it as New, for triage. Only an item whose project fields
 * weren't read at all (no node id) falls back to its labels, so a failed read
 * never makes everything look new.
 */
export const statusesOf = (c: Pick<Config, 'github'>, i: StatusItem): string[] =>
  statusesIn(statusSource(c), i)

/** statusesOf, given the source rather than the config. */
export function statusesIn(source: 'labels' | 'project', i: StatusItem): string[] {
  if (source === 'project' && (i.projectItemId !== undefined || i.nodeId !== undefined)) {
    if (i.projectItemId === undefined) return []
    const l = labelOfStatus(i.projectStatus)
    return l ? [l] : []
  }
  return i.labels.filter(isStatus)
}

/**
 * A status as a line for the loop or a person names it: the label while the
 * labels are the source, the project's option (`Ready`) once it is.
 */
export const statusWord = (c: Pick<Config, 'github'>, label: string): string =>
  statusSource(c) === 'project' ? (PROJECT_STATUS[label] ?? label) : label

export const hasStatus = (c: Pick<Config, 'github'>, i: StatusItem, label: string): boolean =>
  statusesOf(c, i).includes(label)

/** Whether the item has any status (not new). */
export const hasAnyStatus = (c: Pick<Config, 'github'>, i: StatusItem): boolean =>
  statusesOf(c, i).length > 0

/**
 * The item's labels with its status/* ones as the source has them: for code
 * that reads one label list (a triage verdict's change, launch next's rank).
 * The labels themselves when they're the source.
 */
export function statusView(c: Pick<Config, 'github'>, i: StatusItem): string[] {
  if (statusSource(c) === 'labels') return i.labels
  return [...i.labels.filter((l) => !isStatus(l)), ...statusesOf(c, i)]
}

/** The project Status for a set of status labels: the most telling, New for none. */
export function projectStatusFor(labels: string[]): string {
  const s = PRECEDENCE.find((l) => labels.includes(l))
  return s ? (PROJECT_STATUS[s] ?? NEW) : NEW
}

/**
 * The item's status changes as label events, oldest first: its label events
 * when the labels are the source; otherwise its project Status changes, each
 * as the label it is (New as `status/new`, Done as `status/done`). An item
 * not in the project yet keeps its label events.
 */
export const statusEventsOf = (c: Pick<Config, 'github'>, i: EventItem): LabelEvent[] =>
  statusEventsIn(statusSource(c), i, c.github.project?.cutoverAt)

type EventItem = {
  labelEvents?: LabelEvent[]
  statusEvents?: StatusEvent[]
  projectItemId?: string
}

/**
 * statusEventsOf, given the source rather than the config. With `cutoverAt`
 * (manager.yaml github.project), the label events before it come first,
 * then the project's from it on: what the project showed before the cutover
 * was the labels, copied by the bot.
 */
export function statusEventsIn(
  source: 'labels' | 'project',
  i: EventItem,
  cutoverAt?: string,
): LabelEvent[] {
  if (source === 'labels' || i.projectItemId === undefined) return i.labelEvents ?? []
  const project = (i.statusEvents ?? [])
    .filter((e) => cutoverAt === undefined || e.at >= cutoverAt)
    .map((e) => ({
      label: labelOfStatus(e.status) ?? `status/${e.status.toLowerCase().replace(/\s+/g, '-')}`,
      at: e.at,
      ...(e.by ? { by: e.by } : {}),
    }))
  if (cutoverAt === undefined) return project
  return [...(i.labelEvents ?? []).filter((e) => e.at < cutoverAt), ...project]
}

/** What routeStatus knows of an item: its status, its project item, and its node id. */
export type StatusFind = (
  repo: string,
  number: number,
) => (StatusItem & { nodeId?: string }) | undefined

/**
 * The plan with its status changes routed by mode. `label` actions say a
 * status change in status/* labels; here, per mode:
 *
 * - labels: unchanged.
 * - dual: each stays, and a `setStatus` follows it with the Status the
 *   item's labels will have.
 * - project: its status labels come off it (the action goes, if nothing is
 *   left), and a `setStatus` takes their place.
 *
 * A `closeIssue` is followed by a `setStatus` to Done in both. A `setStatus`
 * the project already shows is left out, and only an item's last one is
 * kept. `find` gives an item's current status; unknown, it is
 * taken to have none.
 */
export function routeStatus(
  actions: Action[],
  c: Pick<Config, 'github'>,
  find?: StatusFind,
): Action[] {
  const mode = statusMode(c)
  if (mode === 'labels') return actions
  const now = new Map<string, string[]>()
  const shown = new Map<string, string | undefined>()
  const made = new Set<Action>()
  const out: Action[] = []
  const set = (a: Action) => {
    made.add(a)
    out.push(a)
  }
  for (const a of actions) {
    // A closed issue is Done (no project workflow does it: owner, 2026-12-16).
    if (a.kind === 'closeIssue') {
      out.push(a)
      const item = find?.(a.repo, a.number)
      const key = `${a.repo}#${a.number}`
      if (!shown.has(key))
        shown.set(key, item?.projectItemId !== undefined ? item.projectStatus || NEW : undefined)
      set({
        kind: 'setStatus',
        rule: a.rule,
        why: 'closed',
        gate: a.gate,
        target: { type: 'issue', repo: a.repo, number: a.number },
        status: DONE,
        ...(item?.projectItemId ? { itemId: item.projectItemId } : {}),
        ...(item?.nodeId ? { contentId: item.nodeId } : {}),
      })
      continue
    }
    if (a.kind !== 'label' || ![...a.add, ...a.remove].some(isStatus)) {
      out.push(a)
      continue
    }
    const key = `${a.target.repo}#${a.target.number}`
    const item = find?.(a.target.repo, a.target.number)
    if (!shown.has(key))
      shown.set(key, item?.projectItemId !== undefined ? item.projectStatus || NEW : undefined)
    const before = now.get(key) ?? (item ? statusesOf(c, item) : [])
    const remove = a.remove.filter(isStatus)
    const after = [
      ...new Set([...before.filter((s) => !remove.includes(s)), ...a.add.filter(isStatus)]),
    ]
    now.set(key, after)
    if (mode === 'dual') out.push(a)
    else {
      const rest = {
        ...a,
        add: a.add.filter((l) => !isStatus(l)),
        remove: a.remove.filter((l) => !isStatus(l)),
      }
      if (rest.add.length > 0 || rest.remove.length > 0) out.push(rest)
    }
    const status = projectStatusFor(after)
    set({
      kind: 'setStatus',
      rule: a.rule,
      why: a.why,
      gate: a.gate,
      target: a.target,
      status,
      ...(item?.projectItemId ? { itemId: item.projectItemId } : {}),
      ...(item?.nodeId ? { contentId: item.nodeId } : {}),
    })
  }
  // Only each item's last Status, one made here over one a rule built (the
  // project-sync rule's, from the labels before this run's changes), and
  // none the project already shows.
  const last = new Map<string, Action>()
  for (const a of out) {
    if (a.kind !== 'setStatus') continue
    const k = targetKey(a.target)
    const prev = last.get(k)
    if (!prev || made.has(a) || !made.has(prev)) last.set(k, a)
  }
  return out.filter(
    (a) =>
      a.kind !== 'setStatus' ||
      (last.get(targetKey(a.target)) === a &&
        (!made.has(a) || shown.get(targetKey(a.target)) !== a.status)),
  )
}

const targetKey = (t: LabelTarget): string => `${t.repo}#${t.number}`

/** The writes a project Status takes: GitHub's two project mutations, and the reads around them. */
export interface ProjectWriter {
  /** The project's id, its Status field's id, and each option's id by name. */
  projectStatusField(
    owner: string,
    number: number,
  ): Promise<{ projectId: string; fieldId: string; options: Record<string, string> }>
  /** An issue's or PR's node id. */
  contentId(repo: string, number: number): Promise<string>
  /** addProjectV2ItemById: the item's id (the existing one, if it's in the project already). */
  addProjectItem(projectId: string, contentId: string): Promise<string>
  /** updateProjectV2ItemFieldValue on a single-select field. */
  setProjectItemStatus(
    projectId: string,
    itemId: string,
    fieldId: string,
    optionId: string,
  ): Promise<void>
}

/** An item of the project, as `factory project-sync` reads them all. */
export type ProjectItem = {
  id: string
  status: string
  repo: string
  number: number
  state: 'OPEN' | 'CLOSED' | 'MERGED'
}

/** Every item of a project, page by page. */
export interface ProjectItemsReader {
  listProjectItems(owner: string, number: number): Promise<ProjectItem[]>
}

/** One issue's or PR's Status in a project, and its labels (`factory item-status`). */
export type ItemStatus = {
  nodeId: string
  labels: string[]
  /** Its item in the project; undefined: not in it. */
  itemId?: string
  /** Its Status there; '' for none. */
  status?: string
}

export interface ItemStatusReader {
  itemStatus(
    repo: string,
    number: number,
    p: { owner: string; number: number },
  ): Promise<ItemStatus>
}

/**
 * The Status option a word names: an option itself ("In review", any case),
 * or a status label (`status/in-review`); undefined for anything else.
 */
export function statusNamed(word: string): string | undefined {
  const w = word.trim().toLowerCase()
  const all = [NEW, ...Object.values(PROJECT_STATUS), DONE]
  return (
    all.find((o) => o.toLowerCase() === w) ??
    PROJECT_STATUS[w] ??
    all.find((o) => o.toLowerCase().replace(/\s+/g, '-') === w)
  )
}

/**
 * Sets items' Status in the configured project. The project's field and
 * option ids are looked up once, by name, on the first write.
 */
export class ProjectStatus {
  private readonly w: ProjectWriter
  private readonly owner: string
  private readonly number: number
  private field?: Promise<{ projectId: string; fieldId: string; options: Record<string, string> }>
  constructor(w: ProjectWriter, p: { owner: string; number: number }) {
    this.w = w
    this.owner = p.owner
    this.number = p.number
  }

  async set(
    t: { repo: string; number: number },
    status: string,
    known: { itemId?: string; contentId?: string } = {},
  ): Promise<string> {
    this.field ??= this.w.projectStatusField(this.owner, this.number)
    const f = await this.field.catch((e: unknown) => {
      this.field = undefined
      throw e
    })
    const option = f.options[status]
    if (!option)
      throw new Error(`project ${this.owner}#${this.number} has no Status option "${status}"`)
    let itemId = known.itemId
    if (!itemId) {
      const content = known.contentId ?? (await this.w.contentId(t.repo, t.number))
      itemId = await this.w.addProjectItem(f.projectId, content)
    }
    await this.w.setProjectItemStatus(f.projectId, itemId, f.fieldId, option)
    return itemId
  }
}

/** A project status writer for a config, when it writes the project at all. */
export function projectWriterFor(
  c: Pick<Config, 'github'>,
  w: ProjectWriter | undefined,
): ProjectStatus | undefined {
  const p = c.github.project
  return p && w && statusMode(c) !== 'labels' ? new ProjectStatus(w, p) : undefined
}
