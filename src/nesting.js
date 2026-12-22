import { unwrap } from './modules.js'
import { walk } from './imports.js'
import { isFunction } from './render.js'

const BLOCKS = new Set(['address', 'article', 'aside', 'blockquote', 'details', 'dialog', 'div', 'dl', 'fieldset', 'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'main', 'menu', 'nav', 'ol', 'p', 'pre', 'section', 'table', 'ul'])
/** Tags after which a <p> or <a> outside no longer matters to the parser. */
const RESET = new Set(['object', 'template', 'svg', 'foreignObject', 'td', 'th', 'caption'])

/** What a browser does to HTML that isn't allowed, which leaves React looking at another page. @param {string} tag @param {string[]} above nearest last @returns {string | null} */
export function misplaced(tag, above) {
  const parent = above.at(-1)
  const after = above.slice(Math.max(...above.map((t, i) => (RESET.has(t) ? i : -1)), -1) + 1)
  if (BLOCKS.has(tag) && after.includes('p')) return `<${tag}> can't be inside <p>, so the browser ends the paragraph early`
  if (/^(a|button|form)$/.test(tag) && after.includes(tag)) return `<${tag}> can't be inside another <${tag}>`
  if (tag === 'tr' && parent === 'table') return 'a <tr> directly in a <table> gets a <tbody> around it in the browser'
  if (/^(td|th)$/.test(tag) && parent && !/^(tr|template)$/.test(parent)) return `<${tag}> has to be in a <tr>, not in <${parent}>`
  if (/^(tbody|thead|tfoot)$/.test(tag) && parent && parent !== 'table') return `<${tag}> has to be in a <table>, not in <${parent}>`
  if (parent && /^(table|tbody|thead|tfoot|tr)$/.test(parent) && !/^(caption|colgroup|col|tbody|thead|tfoot|tr|td|th|script|style|template)$/.test(tag)) return `<${tag}> can't be directly in <${parent}>, so the browser moves it out of the table`
  return null
}

/**
 * Tags that a browser would rearrange, also when one of them is inside another component.
 * @param {import('./modules.js').ModuleGraph} graph @param {import('./modules.js').Module} mod
 * @returns {{ what: string, line: number, via: string | null }[]}
 */
export function nestingIn(graph, mod) {
  /** @type {{ what: string, line: number, via: string | null }[]} */
  const found = []
  const inside = new Set()
  const visit = (/** @type {any} */ element, /** @type {string[]} */ above) => {
    const tag = tagName(element)
    let next = above
    if (tag && /^[a-z]/.test(tag)) {
      const problem = misplaced(tag, above)
      if (problem) found.push({ what: problem, line: element.loc.start.line, via: null })
      next = [...above, tag]
    } else if (tag) {
      const root = rootTag(graph, mod, tag)
      const problem = root && misplaced(root, above)
      if (problem) found.push({ what: `<${tag}> renders ${/^[aeiou]/.test(root) ? 'an' : 'a'} <${root}>, and ${problem}`, line: element.loc.start.line, via: tag })
      // where the children end up inside a component isn't known
      next = tag === 'Fragment' ? above : tag === 'Link' && linkFrom(mod) ? [...above, 'a'] : []
    }
    walk({ type: 'x', children: element.children }, (n) => {
      if (n.type === 'JSXElement') { inside.add(n); visit(n, next); return false }
      if (n.type === 'JSXAttribute') return false
    })
  }
  walk(mod.ast.program, (n) => { if (n.type === 'JSXElement' && !inside.has(n)) visit(n, []) })
  return found
}

/** @param {any} element @returns {string | null} */
const tagName = (element) => element.openingElement.name.name ?? element.openingElement.name.property?.name ?? null
/** @param {import('./modules.js').Module} mod */
const linkFrom = (mod) => { const b = mod.bindings.get('Link'); return b?.kind === 'import' && b.source === 'next/link' }

/** The outermost HTML tag that a component of this project renders. @param {import('./modules.js').ModuleGraph} graph @param {import('./modules.js').Module} mod @param {string} name @param {number} [depth] @returns {string | null} */
function rootTag(graph, mod, name, depth = 0) {
  if (name === 'Link' && linkFrom(mod)) return 'a'
  if (depth > 5) return null
  const target = graph.findBinding(mod, name)
  if (!target || 'external' in target) return null
  let fn = unwrap(target.node)
  while (/CallExpression$/.test(fn?.type ?? '')) fn = unwrap(fn.arguments[0]) // memo(...), forwardRef(...)
  if (!isFunction(fn)) return null
  /** @type {any[]} */
  const results = []
  if (fn.body.type !== 'BlockStatement') results.push(fn.body)
  else walk(fn.body, (n) => { if (isFunction(n)) return false; if (n.type === 'ReturnStatement' && n.argument) results.push(n.argument) })
  const tags = results.map((r) => unwrap(r)).filter((r) => r.type === 'JSXElement').map((r) => {
    const tag = tagName(r)
    return tag && !/^[a-z]/.test(tag) ? rootTag(graph, target.mod, tag, depth + 1) : tag
  })
  return tags.length && tags.every((t) => t && t === tags[0]) ? tags[0] : null
}
