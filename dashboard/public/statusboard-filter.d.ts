// Types for statusboard-filter.js, the pipeline page's filter, which the
// browser loads as it is and the tests import.
export type Filter = Partial<
  Record<'tile' | 'kind' | 'repo' | 'group' | 'status' | 'stage' | 'age', string>
>
export const KEYS: readonly string[]
export function parseFilter(hash: string): Filter
export function formatFilter(f: Filter): string
export function isEmpty(f: Filter | undefined): boolean
export function matches(item: Record<string, string | undefined>, f: Filter): boolean
export function describe(f: Filter, names?: Record<string, Record<string, string>>): string
