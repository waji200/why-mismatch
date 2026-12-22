import path from 'node:path'
import { importsOf, walk } from './imports.js'
import { findRoutes } from './routes.js'

/** dynamic(() => import('./map'), { ssr: false }) @param {import('./modules.js').Module} mod */
function notRenderedOnServer(mod) {
  /** @type {Set<string>} */
  const sources = new Set()
  walk(mod.ast.program, (node) => {
    if (node.type !== 'CallExpression' || node.callee.name !== 'dynamic') return
    const off = node.arguments[1]?.properties?.some((/** @type {any} */ p) => p.key?.name === 'ssr' && p.value?.value === false)
    if (off) walk(node.arguments[0], (n) => { if (n.type === 'StringLiteral') sources.add(n.value) })
  })
  return sources
}

/**
 * Every file that takes part in rendering, and the ones that are rendered twice: once on the server and again in the browser.
 * @param {import('./project.js').Project} project
 */
export function renderedFiles(project) {
  const { graph } = project
  const directives = (/** @type {string} */ file) => graph.load(file)?.directives ?? []
  const targets = (/** @type {string} */ file) => {
    const mod = graph.load(file)
    if (!mod) return []
    const onlyInBrowser = notRenderedOnServer(mod)
    return importsOf(mod).filter((i) => !onlyInBrowser.has(i.source)).flatMap((i) => graph.resolve(file, i.source) ?? [])
  }
  /** @type {Set<string>} */
  const browser = new Set()
  /** @type {Set<string>} */
  const server = new Set()
  /** @param {string} start @param {boolean} inBrowser */
  const enter = (start, inBrowser) => {
    const queue = [{ file: start, inBrowser }]
    for (const next of queue) {
      const marks = directives(next.file)
      const client = marks.includes('use server') ? false : next.inBrowser || marks.includes('use client')
      const seen = client ? browser : server
      if (seen.has(next.file)) continue
      seen.add(next.file)
      for (const file of targets(next.file)) queue.push({ file, inBrowser: client })
    }
  }
  for (const route of findRoutes(project)) for (const { file } of route.files) enter(file, route.router === 'pages' && route.kind === 'page')
  for (const name of ['instrumentation-client', 'src/instrumentation-client']) {
    const file = graph.resolve(path.join(project.root, 'x'), `./${name}`)
    if (file) enter(file, true)
  }
  return { twice: browser, all: new Set([...server, ...browser]) }
}
