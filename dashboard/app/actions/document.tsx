import type { Handle, RemixNode } from 'remix/component'
import { css } from 'remix/component'

export interface DocumentProps {
  children?: RemixNode
  head?: RemixNode
  title?: string
}

const DEFAULT_TITLE = 'Dashboard'

export function Document(handle: Handle<DocumentProps>) {
  return () => {
    let { children, head, title = DEFAULT_TITLE } = handle.props

    return (
      <html lang="en">
        <head>
          <meta charSet="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <meta name="color-scheme" content="light dark" />
          <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
          <title>{title}</title>
          {head}
          {/* No Remix browser runtime: its in-place navigation swaps pages
              without running their scripts (sign-in, theme, live updates),
              and these pages have no client components to hydrate. */}
        </head>
        <body mix={css({ margin: 0 })}>{children}</body>
      </html>
    )
  }
}
