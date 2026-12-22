// Finds the Next.js app and reads the settings that change how routes render.
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { ModuleGraph, parseModule, unwrap, readJson } from './modules.js'

/**
 * @typedef {{ match: (source: string) => string | null, targets: string[] }} Alias
 * @typedef {{
 *   root: string, name: string, version: string | null, major: number,
 *   appDir: string | null, pagesDir: string | null, distDir: string,
 *   cacheComponents: boolean, staticExport: boolean, pageExtensions: string[], graph: ModuleGraph,
 * }} Project
 */

export class UsageError extends Error {}

/** @param {string} root @param {{ nextVersion?: string }} [options] @returns {Project} */
export function loadProject(root, { nextVersion: given } = {}) {
  root = path.resolve(root)
  if (!fs.existsSync(root)) throw new UsageError(`There is no folder at ${root}`)
  const dir = (/** @type {string} */ name) =>
    [path.join(root, name), path.join(root, 'src', name)].find((d) => fs.statSync(d, { throwIfNoEntry: false })?.isDirectory()) ?? null
  const appDir = dir('app')
  const pagesDir = dir('pages')
  const pkg = readJson(path.join(root, 'package.json')) ?? {}
  if (!appDir && !pagesDir) {
    throw new UsageError(`No app/ or pages/ folder in ${root}. Run this in the folder that holds your next.config file, or pass its path.`)
  }
  const version = given ?? nextVersion(root, pkg)
  const config = readConfig(root)
  return {
    root,
    name: pkg.name ?? path.basename(root),
    version,
    major: Number.parseInt(version?.match(/\d+/)?.[0] ?? '16', 10),
    appDir,
    pagesDir,
    distDir: path.join(root, typeof config.distDir === 'string' ? config.distDir : '.next'),
    cacheComponents: config.cacheComponents === true || config['experimental.cacheComponents'] === true || config['experimental.dynamicIO'] === true,
    staticExport: config.output === 'export',
    pageExtensions: Array.isArray(config.pageExtensions) ? config.pageExtensions : ['tsx', 'ts', 'jsx', 'js'],
    graph: new ModuleGraph({ root, aliases: readAliases(root) }),
  }
}

/** @param {string} root @param {any} pkg */
function nextVersion(root, pkg) {
  try {
    const installed = createRequire(path.join(root, 'package.json')).resolve('next/package.json')
    return /** @type {string} */ (readJson(installed).version)
  } catch {
    return (pkg.dependencies?.next ?? pkg.devDependencies?.next)?.match(/\d+[\w.-]*/)?.[0] ?? null
  }
}

/** Reads literal settings from next.config without running it.
 * @param {string} root @returns {Record<string, any>} */
function readConfig(root) {
  /** @type {Record<string, any>} */
  const found = {}
  for (const ext of ['ts', 'mts', 'mjs', 'js', 'cjs']) {
    const mod = parseModule(path.join(root, `next.config.${ext}`))
    if (!mod) continue
    /** @param {any} node */
    const visit = (node) => {
      if (!node || typeof node !== 'object') return
      if (node.type === 'ObjectProperty') {
        const key = node.key.name ?? node.key.value
        const value = unwrap(node.value)
        if (['BooleanLiteral', 'StringLiteral'].includes(value?.type)) found[key] ??= value.value
        if (value?.type === 'ArrayExpression') found[key] ??= value.elements.map((/** @type {any} */ e) => e?.value).filter(Boolean)
      }
      for (const [k, v] of Object.entries(node)) {
        if (k === 'loc') continue
        if (Array.isArray(v)) v.forEach(visit)
        else if (v && typeof v === 'object') visit(v)
      }
    }
    visit(mod.ast.program)
    break
  }
  return found
}

/** @param {string} root @returns {Alias[]} */
export function readAliases(root) {
  /** @type {Alias[]} */
  const aliases = []
  const seen = new Set()
  /** @param {string} file */
  const read = (file) => {
    if (seen.has(file) || !fs.existsSync(file)) return
    seen.add(file)
    const json = parseJsonc(fs.readFileSync(file, 'utf8'))
    if (!json) return
    const options = json.compilerOptions ?? {}
    const base = path.resolve(path.dirname(file), options.baseUrl ?? '.')
    if (options.paths && aliases.length === 0) {
      const entries = Object.entries(options.paths).sort(([a], [b]) => b.length - a.length)
      for (const [pattern, targets] of entries) {
        aliases.push({ match: matcher(pattern), targets: /** @type {string[]} */ (targets).map((t) => path.resolve(base, t)) })
      }
    }
    if (options.baseUrl) aliases.push({ match: (s) => s, targets: [path.join(base, '*')] })
    for (const parent of [json.extends ?? []].flat()) {
      if (parent.startsWith('.') || path.isAbsolute(parent)) {
        const p = path.resolve(path.dirname(file), parent)
        read(p.endsWith('.json') ? p : `${p}.json`)
      }
    }
  }
  read(path.join(root, 'tsconfig.json'))
  if (seen.size === 0) read(path.join(root, 'jsconfig.json'))
  return aliases
}

/** @param {string} pattern @returns {Alias['match']} */
function matcher(pattern) {
  const star = pattern.indexOf('*')
  if (star < 0) return (source) => (source === pattern ? '' : null)
  const [before, after] = [pattern.slice(0, star), pattern.slice(star + 1)]
  return (source) =>
    source.length >= before.length + after.length && source.startsWith(before) && source.endsWith(after)
      ? source.slice(before.length, source.length - after.length)
      : null
}

/** tsconfig files allow comments and trailing commas. @param {string} text */
export function parseJsonc(text) {
  const bare = text
    .replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (_, string) => string ?? '')
    .replace(/("(?:\\.|[^"\\])*")|,(?=\s*[}\]])/g, (_, string) => string ?? '')
  try {
    return JSON.parse(bare)
  } catch {
    return null
  }
}
