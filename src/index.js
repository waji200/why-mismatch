import fs from 'node:fs'
import path from 'node:path'
import { renderedFiles } from './browser.js'
import { unwrap } from './modules.js'
import { nestingIn } from './nesting.js'
import { loadProject } from './project.js'
import { differs, isFunction, namesUsed, onlyCompared, patternNames, whileRendering } from './render.js'
import { walk } from './imports.js'

export { UsageError } from './project.js'
/** @typedef {import('./render.js').Finding} Finding */

/** @param {string} dir */
export function whyMismatch(dir) {
  const project = loadProject(dir)
  const { graph, root } = project
  const rel = (/** @type {string} */ file) => path.relative(root, file).split(path.sep).join('/')
  const { twice, all } = renderedFiles(project)
  /** @type {Map<string, Finding>} */
  const found = new Map()
  const add = (/** @type {Finding} */ f) => { const key = `${f.file}:${f.line}:${f.what}`; if (!found.has(key)) found.set(key, f) }

  for (const file of twice) {
    const mod = graph.load(file)
    if (!mod) continue
    for (const { name, fn } of components(mod)) check(mod, fn, name, 0, new Set())
  }
  for (const file of all) {
    const mod = graph.load(file)
    if (mod) for (const n of nestingIn(graph, mod)) add({ kind: 'nesting', what: n.what, fix: 'Use tags that may go there, for example <div> or <span>.', file: rel(file), line: n.line, component: '', via: n.via })
  }

  /** @param {import('./modules.js').Module} mod @param {any} fn @param {string} component @param {number} depth @param {Set<any>} seen */
  function check(mod, fn, component, depth, seen) {
    if (seen.has(fn) || depth > 5) return
    seen.add(fn)
    const used = namesUsed(fn)
    const idle = new Set()
    walk(fn.body, (n) => {
      // const now = Date.now(), only looked at in a click handler
      if (n.type === 'VariableDeclarator' && n.init) {
        const names = patternNames(n.id).map((p) => p.name)
        if (names.length && names.every((name) => (used.get(name) ?? 0) <= 1)) idle.add(n)
      }
    })
    const report = (/** @type {any} */ node, /** @type {import('./modules.js').Module} */ where, /** @type {string | null} */ via) => {
      const d = differs(node, where)
      if (d) add({ ...d, file: rel(where.file), line: node.loc.start.line, component, via, ...(d.kind === 'clock' && onlyCompared(fn, node) ? { unlikely: true } : {}) })
    }
    whileRendering(fn, (node) => {
      if (idle.has(node)) return false
      report(node, mod, depth ? component : null)
      if (node.type === 'Identifier') {
        // const id = Math.random() at the top of the file
        const binding = mod.bindings.get(node.name)
        if (binding?.kind === 'local' && binding.node && !isFunction(unwrap(binding.node)) && !/Class/.test(binding.node.type)) walk(binding.node, (n) => { if (isFunction(n)) return false; report(n, mod, null) })
      }
      if (/CallExpression$/.test(node.type) && unwrap(node.callee).type === 'Identifier') {
        const target = graph.findBinding(mod, unwrap(node.callee).name)
        if (target && !('external' in target) && isFunction(unwrap(target.node)) && !target.mod.directives.includes('use server')) check(target.mod, unwrap(target.node), component, depth + 1, seen)
      }
    })
  }

  const order = { nesting: 5, browser: 2, random: 1, clock: 0, locale: 3, timezone: 4 }
  return { root, name: project.name, files: twice.size, findings: [...found.values()].sort((a, b) => order[a.kind] - order[b.kind] || a.file.localeCompare(b.file) || a.line - b.line) }
}
/** @typedef {ReturnType<typeof whyMismatch>} Report */

/** Functions that React calls to render: components, by their capital letter. Hooks are followed from there. @param {import('./modules.js').Module} mod */
function components(mod) {
  /** @type {{ name: string, fn: any }[]} */
  const out = []
  const inner = (/** @type {any} */ node) => { node = unwrap(node); while (/CallExpression$/.test(node?.type ?? '') && /^(memo|forwardRef|observer)$/.test(node.callee.name ?? node.callee.property?.name ?? '')) node = unwrap(node.arguments[0]); return node }
  for (const [name, b] of mod.bindings) if (/^[A-Z]/.test(name) && b.kind === 'local' && isFunction(inner(b.node))) out.push({ name, fn: inner(b.node) })
  const main = mod.exports.get('default')
  if (main && 'node' in main && isFunction(inner(main.node)) && !out.some((c) => c.fn === inner(main.node))) out.push({ name: path.basename(mod.file).replace(/\.\w+$/, ''), fn: inner(main.node) })
  return out
}

/** The line itself, to show next to a finding. @param {string} root @param {Finding} f */
export const sourceLine = (root, f) => fs.readFileSync(path.join(root, f.file), 'utf8').split('\n')[f.line - 1]?.trim() ?? ''
