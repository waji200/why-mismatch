import { patternNames, unwrap } from './modules.js'
import { walk } from './imports.js'

/**
 * @typedef {import('./modules.js').Module} Module
 * @typedef {{ kind: 'clock' | 'random' | 'locale' | 'timezone' | 'browser' | 'nesting', what: string, fix: string, file: string, line: number, component: string, via: string | null, unlikely?: boolean }} Finding
 */

export const isFunction = (/** @type {any} */ n) => /Function(Declaration|Expression)$|^(Object|Class)Method$/.test(n?.type ?? '')

/** Callbacks that run right away, while rendering. Everything else (effects, handlers) runs later. */
const NOW = /^(useMemo|useState|useReducer|useSyncExternalStore|map|filter|reduce|forEach|find|findIndex|findLast|some|every|flatMap|sort|toSorted|from|memo|forwardRef)$/

const FIX = {
  value: 'Set it in useEffect, or make it on the server and pass it down as a prop.',
  id: 'Use useId() for ids. For anything else, set it in useEffect or pass it down from the server.',
  locale: 'Name the locale and the time zone, or format it in useEffect.',
  zone: 'The server is usually on UTC and your visitor is not. Name the time zone, or do this in useEffect.',
  browser: 'Render the same thing both times, and switch in useEffect. useSyncExternalStore has a separate value for the server.',
}

/** Something that gives another answer on the server than in the browser. @param {any} node @param {Module} mod @returns {{ kind: Finding['kind'], what: string, fix: string } | null} */
export function differs(node, mod) {
  if (node.type === 'NewExpression' && node.callee.name === 'Date' && !node.arguments.length) return { kind: 'clock', what: 'new Date() is a different moment on the server and in the browser', fix: FIX.value }
  if (node.type === 'UnaryExpression' && node.operator === 'typeof' && /^(window|document|navigator|localStorage)$/.test(node.argument.name ?? '')) {
    return { kind: 'browser', what: `typeof ${node.argument.name} has another answer on the server`, fix: FIX.browser }
  }
  if (node.type === 'NewExpression' || node.type === 'CallExpression') {
    const intl = /MemberExpression$/.test(node.callee.type) && node.callee.object.name === 'Intl' ? node.callee.property.name : null
    if (intl === 'DateTimeFormat' && !(node.arguments[0] && hasZone(node.arguments[1]))) return { kind: 'locale', what: 'Intl.DateTimeFormat uses the locale and time zone of wherever it runs', fix: FIX.locale }
    if (intl === 'NumberFormat' && !node.arguments[0]) return { kind: 'locale', what: 'Intl.NumberFormat() uses the locale of wherever it runs', fix: 'Name the locale.' }
  }
  if (!/CallExpression$/.test(node.type)) return null
  const callee = unwrap(node.callee)
  if (callee.type === 'Identifier') {
    const binding = mod.bindings.get(callee.name)
    if (callee.name === 'Date') return { kind: 'clock', what: 'Date() is a different moment on the server and in the browser', fix: FIX.value }
    if (binding?.kind !== 'import') return null
    if (/^(nanoid|uuid|@paralleldrive\/cuid2|ulid|cuid)$/.test(binding.source) && !/^(v5|v3|validate|parse|customAlphabet)$/.test(binding.imported)) return { kind: 'random', what: `${callee.name}() makes another id each time`, fix: FIX.id }
    if (/^date-fns(\/|$)/.test(binding.source) && /^(format|formatDistanceToNow|formatRelative|startOfDay|endOfDay|isToday|isTomorrow|isYesterday)$/.test(binding.imported === 'default' ? binding.source.split('/').at(-1) ?? '' : binding.imported)) return { kind: 'timezone', what: `${callee.name}() from date-fns uses the time zone or clock of wherever it runs`, fix: FIX.zone }
    return null
  }
  if (!/MemberExpression$/.test(callee.type) || callee.computed) return null
  const name = callee.property.name
  const object = unwrap(callee.object)
  if (object.name === 'Date' && name === 'now') return { kind: 'clock', what: 'Date.now() is a different moment on the server and in the browser', fix: FIX.value }
  if (object.name === 'performance' && name === 'now') return { kind: 'clock', what: 'performance.now() is different on the server and in the browser', fix: FIX.value }
  if (object.name === 'Math' && name === 'random') return { kind: 'random', what: 'Math.random() gives another number each time', fix: FIX.id }
  if (object.name === 'crypto' && /^(randomUUID|getRandomValues)$/.test(name)) return { kind: 'random', what: `crypto.${name}() gives another value each time`, fix: FIX.id }
  if (/^toLocale(Date|Time)String$/.test(name) && !(node.arguments[0] && node.arguments[0].name !== 'undefined' && hasZone(node.arguments[1]))) return { kind: 'locale', what: `${name}() uses the locale and time zone of wherever it runs`, fix: FIX.locale }
  if (name === 'toLocaleString' && (!node.arguments[0] || node.arguments[0].name === 'undefined')) return { kind: 'locale', what: 'toLocaleString() uses the locale of wherever it runs', fix: 'Name the locale, and for a date the time zone too.' }
  if (/^get(Hours|Minutes|Date|Day|Month|FullYear|TimezoneOffset)$/.test(name) && !node.arguments.length) return { kind: 'timezone', what: `${name}() depends on the time zone of wherever it runs`, fix: 'The server is usually on UTC and your visitor is not. Use the getUTC version, or do this in useEffect.' }
  if (/^(localStorage|sessionStorage)$/.test(object.name ?? '') || (object.property && /^(localStorage|sessionStorage)$/.test(object.property.name ?? ''))) return { kind: 'browser', what: `${object.name ?? object.property.name} only exists in the browser`, fix: 'Read it in useEffect, or with useSyncExternalStore.' }
  return null
}

/** @param {any} options */
const hasZone = (options) => Boolean(options) && (options.type !== 'ObjectExpression' || options.properties.some((/** @type {any} */ p) => p.type === 'SpreadElement' || p.key?.name === 'timeZone'))

/**
 * The nodes of a function that run while it renders, leaving out what waits for later.
 * @param {any} fn @param {(node: any) => boolean | void} visit
 */
export function whileRendering(fn, visit) {
  const mounted = mountFlags(fn)
  const isMounted = (/** @type {any} */ n) => n?.type === 'Identifier' && mounted.has(n.name)
  const notMounted = (/** @type {any} */ n) => n?.type === 'UnaryExpression' && n.operator === '!' && isMounted(n.argument)
  const later = new Set()

  walk(fn.body, (node) => {
    if (later.has(node)) return false
    // if (!mounted) return null: whatever comes after only runs in the browser
    if (node.type === 'BlockStatement') {
      const at = node.body.findIndex((/** @type {any} */ s) => s.type === 'IfStatement' && notMounted(s.test) && returns(s.consequent))
      if (at >= 0) for (const s of node.body.slice(at)) later.add(s)
    }
    if (node.type === 'LogicalExpression' && node.operator === '&&' && isMounted(node.left)) later.add(node.right)
    if (node.type === 'ConditionalExpression') {
      if (isMounted(node.test)) later.add(node.consequent)
      if (notMounted(node.test)) later.add(node.alternate)
    }
    if (node.type === 'JSXAttribute' && (node.name.name === 'key' || node.name.name === 'ref')) return false
    // the warning is switched off for this element and its text
    if (node.type === 'JSXElement' && node.openingElement.attributes.some((/** @type {any} */ a) => a.name?.name === 'suppressHydrationWarning')) {
      for (const a of node.openingElement.attributes) later.add(a)
      for (const c of node.children) if (c.type === 'JSXExpressionContainer') later.add(c)
    }
    if (/CallExpression$/.test(node.type)) {
      const name = node.callee.name ?? node.callee.property?.name ?? ''
      if (isFunction(unwrap(node.callee))) return visit(node) // an immediately called function
      if (!NOW.test(name)) for (const a of node.arguments) if (isFunction(a)) later.add(a)
      return visit(node)
    }
    if (isFunction(node) && !runsNow(fn, node)) return false
    return visit(node)
  })
}

/** @param {any} statement */
const returns = (statement) => statement.type === 'ReturnStatement' || (statement.type === 'BlockStatement' && statement.body.at(-1)?.type === 'ReturnStatement')

/** Is this inner function handed to something like map() or useMemo()? @param {any} fn @param {any} inner */
function runsNow(fn, inner) {
  let now = false
  walk(fn.body, (n) => {
    if (/CallExpression$/.test(n.type) && (n.arguments.includes(inner) || n.callee === inner || unwrap(n.callee) === inner)) now = true
  })
  return now
}

/** State that starts false and is set to true in an effect: mounted, isClient, hydrated. @param {any} fn @returns {Set<string>} */
function mountFlags(fn) {
  /** @type {Set<string>} */
  const flags = new Set()
  walk(fn.body, (n) => {
    if (n.type !== 'VariableDeclarator' || !/CallExpression$/.test(n.init?.type ?? '')) return
    const name = n.init.callee.name ?? n.init.callee.property?.name ?? ''
    if (name === 'useState' && n.id.type === 'ArrayPattern' && n.init.arguments[0]?.value === false && n.id.elements[1]) {
      const setter = n.id.elements[1].name
      walk(fn.body, (e) => {
        if (/CallExpression$/.test(e.type) && /^use(Layout|Insertion)?Effect$/.test(e.callee.name ?? e.callee.property?.name ?? '')) walk(e.arguments[0], (c) => { if (c.type === 'CallExpression' && c.callee.name === setter && c.arguments[0]?.value === true) flags.add(n.id.elements[0].name) })
      })
    }
    if (/^use(Has|Is)?(Mounted|Hydrated|Client)$/.test(name) && n.id.type === 'Identifier') flags.add(n.id.name)
  })
  return flags
}

/** Names bound in this function that rendering looks at. @param {any} fn */
export function namesUsed(fn) {
  /** @type {Map<string, number>} */
  const used = new Map()
  const labels = new Set() // the now in Date.now(), and keys of objects
  whileRendering(fn, (node) => {
    if (/MemberExpression$/.test(node.type) && !node.computed) labels.add(node.property)
    if (node.type === 'ObjectProperty' && !node.computed && !node.shorthand) labels.add(node.key)
    if (labels.has(node)) return
    if (node.type === 'Identifier' || node.type === 'JSXIdentifier') used.set(node.name, (used.get(node.name) ?? 0) + 1)
  })
  return used
}

/**
 * Is this moment only compared with another one, like `Date.now() > deadline`? Then the answer nearly always
 * agrees, except for a visitor who arrives in the very second it changes.
 * @param {any} fn @param {any} node
 */
export function onlyCompared(fn, node) {
  /** @type {Map<any, any>} */
  const parents = new Map()
  const link = (/** @type {any} */ p) => walk(p, (n) => {
    for (const key of Object.keys(n)) {
      const v = n[key]
      if (key === 'loc') continue
      for (const c of Array.isArray(v) ? v : [v]) if (c && typeof c.type === 'string') parents.set(c, n)
    }
  })
  link(fn.body)
  /** @param {any} n @param {number} depth @returns {boolean} */
  const climb = (n, depth) => {
    for (let p = parents.get(n); p && depth < 6; n = p, p = parents.get(p)) {
      if (p.type === 'BinaryExpression' && /^([<>]=?|[!=]==?)$/.test(p.operator)) return true
      if (p.type === 'BinaryExpression' || /^(MemberExpression|OptionalMemberExpression|ParenthesizedExpression|TSNonNullExpression|TSAsExpression)$/.test(p.type)) continue
      if (/CallExpression$|^NewExpression$/.test(p.type) && (p.callee === n || /^(Math|Date|Number)$/.test(p.callee.object?.name ?? p.callee.name ?? ''))) continue
      if (p.type === 'VariableDeclarator' && p.id.type === 'Identifier') {
        /** @type {any[]} */
        const uses = []
        const label = (/** @type {any} */ x) => { const q = parents.get(x); return !q?.computed && ((/MemberExpression$/.test(q?.type ?? '') && q.property === x) || (q?.type === 'ObjectProperty' && q.key === x && !q.shorthand)) }
        walk(fn.body, (x) => { if (x.type === 'Identifier' && x.name === p.id.name && x !== p.id && !label(x)) uses.push(x) })
        return uses.length > 0 && uses.every((/** @type {any} */ u) => climb(u, depth + 1))
      }
      return false
    }
    return false
  }
  return climb(node, 0)
}

export { patternNames }
