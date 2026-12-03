// Only this machine's names may address the dashboard. Its port is forwarded
// to the owner's machine, where any web page can make the owner's browser
// send it requests; a page that rebinds its own name to 127.0.0.1 would
// then read the dashboard's pages (private repositories' PRs and issues
// included). Its requests carry that page's name in Host, so they are
// refused here. Cross-site writes are refused by cop() (app/router.ts).
import type { Middleware } from 'remix/router'

const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]'])

export function localHostsOnly(extra: string[] = []): Middleware {
  const allowed = new Set([...LOCAL, ...extra.map((h) => h.trim().toLowerCase()).filter(Boolean)])
  return async (context, next) => {
    const host = (context.request.headers.get('host') ?? context.url.host).toLowerCase()
    const name = host.startsWith('[') ? host.slice(0, host.indexOf(']') + 1) : host.split(':')[0]!
    if (!allowed.has(name))
      return new Response('Not a host this dashboard answers to.', { status: 421 })
    return next()
  }
}
