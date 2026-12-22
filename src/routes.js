// Turns the app/ and pages/ folders into a list of routes, each with every file
// that takes part in rendering it.
import fs from 'node:fs'
import path from 'node:path'

/**
 * @typedef {{ file: string, role: 'layout' | 'template' | 'page' | 'loading' | 'default' | 'not-found' | 'route', depth: number, slot?: string }} RouteFile
 * @typedef {{ path: string, kind: 'page' | 'handler' | 'metadata', router: 'app' | 'pages', files: RouteFile[], segments: string[] }} Route
 */

/** @param {import('./project.js').Project} project @returns {Route[]} */
export function findRoutes(project) {
  const routes = [...(project.appDir ? appRoutes(project) : []), ...(project.pagesDir ? pagesRoutes(project) : [])]
  return routes.sort((a, b) => a.path.localeCompare(b.path))
}

/** @param {import('./project.js').Project} project */
function appRoutes(project) {
  /** @type {Route[]} */
  const routes = []
  const find = (/** @type {string} */ dir, /** @type {string} */ name) =>
    project.pageExtensions.map((ext) => path.join(dir, `${name}.${ext}`)).find((f) => fs.existsSync(f)) ?? null

  /** @param {string} dir @param {string[]} segments @param {RouteFile[]} inherited */
  const walk = (dir, segments, inherited) => {
    const depth = segments.length
    /** @type {RouteFile[]} */
    const shell = [...inherited]
    // A not-found boundary is rendered along with the page, so it counts too.
    for (const role of /** @type {const} */ (['layout', 'template', 'loading', 'not-found'])) {
      const file = find(dir, role)
      if (file) shell.push({ file, role, depth })
    }
    const children = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name)
    for (const slot of children.filter((c) => c.startsWith('@'))) shell.push(...slotFiles(path.join(dir, slot), slot, depth, find))

    const url = '/' + segments.filter((s) => !/^\(.*\)$/.test(s)).join('/')
    const page = find(dir, 'page')
    if (page) routes.push({ path: url, kind: 'page', router: 'app', segments, files: [...shell, { file: page, role: 'page', depth }] })
    const handler = find(dir, 'route')
    if (handler) routes.push({ path: url, kind: 'handler', router: 'app', segments, files: [{ file: handler, role: 'route', depth }] })

    for (const child of children) {
      // _private folders, slots and intercepting routes such as (.)photo or (..)photo
      if (child.startsWith('_') || child.startsWith('@') || child.startsWith('(.') || child === 'node_modules') continue
      walk(path.join(dir, child), [...segments, decodeURIComponent(child)], shell)
    }
  }
  walk(/** @type {string} */ (project.appDir), [], [])
  return routes
}

/** @param {string} dir @param {string} slot @param {number} depth @param {(dir: string, name: string) => string | null} find @returns {RouteFile[]} */
function slotFiles(dir, slot, depth, find) {
  /** @type {RouteFile[]} */
  const files = []
  for (const role of /** @type {const} */ (['layout', 'template', 'loading'])) {
    const file = find(dir, role)
    if (file) files.push({ file, role, depth, slot })
  }
  const page = find(dir, 'page')
  const fallback = page ? null : find(dir, 'default')
  if (page) files.push({ file: page, role: 'page', depth, slot })
  if (fallback) files.push({ file: fallback, role: 'default', depth, slot })
  return files
}

/** @param {import('./project.js').Project} project */
function pagesRoutes(project) {
  const root = /** @type {string} */ (project.pagesDir)
  /** @type {Route[]} */
  const routes = []
  /** @param {string} dir */
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        walk(full)
        continue
      }
      const ext = project.pageExtensions.find((e) => entry.name.endsWith(`.${e}`))
      if (!ext || entry.name.endsWith('.d.ts')) continue
      const rel = path.relative(root, full).slice(0, -ext.length - 1).split(path.sep)
      if (rel.length === 1 && ['_app', '_document', '_error'].includes(rel[0])) continue
      if (rel.at(-1) === 'index') rel.pop()
      routes.push({
        path: '/' + rel.join('/'),
        kind: rel[0] === 'api' ? 'handler' : 'page',
        router: 'pages',
        segments: rel,
        files: [{ file: full, role: 'page', depth: rel.length }],
      })
    }
  }
  walk(root)
  return routes
}
