// Issue and PR text is anyone's: markdown rendered from it passes through an
// allowlist before it reaches a page, as GitHub's own rendering does. Kept:
// what GitHub-flavoured markdown produces (and the HTML GitHub allows inside
// it), the classes our renderers add (highlighting, alerts, footnotes), and
// links and images over http(s). Dropped: scripts, styles, event handlers,
// forms, frames, and any other URL scheme.
import sanitizeHtml from 'sanitize-html'

// Ids: a heading's (marked-gfm-heading-id, prefixed h-) or a footnote's.
// Any other id is dropped, so text can't take one the page uses (#gh, #live).
const OWN_ID = /^(h-|footnote-)/

function fix(tagName: string, attribs: sanitizeHtml.Attributes): sanitizeHtml.Tag {
  const a = { ...attribs }
  if (a.id && !OWN_ID.test(a.id)) delete a.id
  if (tagName === 'a') {
    const href = a.href ?? ''
    // A link within the document follows its heading's prefixed id.
    if (/^#(?!footnote-)./.test(href)) a.href = '#h-' + href.slice(1)
    // Links leave the page in a new tab and pass no opener.
    if (/^https?:/i.test(href)) Object.assign(a, { target: '_blank', rel: 'noopener noreferrer' })
  }
  if (tagName === 'input') a.disabled = ''
  return { tagName, attribs: a }
}

const OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: [
    ...sanitizeHtml.defaults.allowedTags,
    'img',
    'details',
    'summary',
    'input',
    'del',
    'ins',
    'kbd',
    'samp',
    'sub',
    'sup',
    'picture',
    'source',
  ],
  allowedAttributes: {
    '*': ['class', 'id', 'title', 'align', 'dir', 'lang'],
    a: ['href', 'name', 'target', 'rel'],
    img: ['src', 'alt', 'width', 'height', 'loading'],
    source: ['srcset', 'media', 'type'],
    input: ['type', 'checked', 'disabled'],
    td: ['colspan', 'rowspan'],
    th: ['colspan', 'rowspan', 'scope'],
    ol: ['start', 'type'],
    details: ['open'],
    code: ['data-lang'],
  },
  // Only the classes our renderers add, never one the text chose: the page's
  // own scripts find their elements by class (and by id, below).
  allowedClasses: {
    '*': [
      'hljs',
      'hljs-*',
      'language-*',
      'hl',
      'mermaid',
      'markdown-alert',
      'markdown-alert-*',
      'footnotes',
      'sr-only',
    ],
  },
  allowedSchemes: ['http', 'https', 'mailto'],
  allowedSchemesByTag: { img: ['http', 'https'], source: ['http', 'https'] },
  allowProtocolRelative: false,
  // A task list's checkbox is all an input may be.
  exclusiveFilter: (frame) => frame.tag === 'input' && frame.attribs.type !== 'checkbox',
  transformTags: { '*': fix },
}

export function sanitize(html: string): string {
  return sanitizeHtml(html, OPTIONS)
}
