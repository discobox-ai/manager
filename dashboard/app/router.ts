import { createRouter, type RouterContext } from 'remix/router'
import { cop } from 'remix/middleware/cop'
import { render } from 'remix/middleware/render'
import { staticFiles } from 'remix/middleware/static'

import controller from './actions/controller.tsx'
import { ALLOWED_HOSTS } from './config.ts'
import { localHostsOnly } from './hosts.ts'
import { routes } from './routes.ts'

export const router = createRouter({
  middleware: [
    localHostsOnly(ALLOWED_HOSTS),
    // A write from another site (a form post, a no-cors fetch) is refused.
    cop(),
    staticFiles(new URL('../public', import.meta.url).pathname, { index: false }),
    render(),
  ],
})

export type AppContext = RouterContext<typeof router>

declare module 'remix' {
  interface RouterTypes {
    context: AppContext
  }
}

router.map(routes, controller)
