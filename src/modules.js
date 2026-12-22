// Parses source files and answers two questions about them:
//   1. what does this name refer to?  (bindings, imports, exports)
//   2. what does this function touch? (see refs.js)
import fs from 'node:fs'
import path from 'node:path'
import { parse } from '@babel/parser'

export const SOURCE_EXTENSIONS = ['.tsx', '.ts', '.jsx', '.js', '.mjs', '.cjs', '.mts', '.cts']

/**
 * @typedef {{ kind: 'import', source: string, imported: string, line: number }} ImportBinding
 * @typedef {{ kind: 'local', node: any, line: number, path: string[] }} LocalBinding
 * @typedef {ImportBinding | LocalBinding} Binding
 * @typedef {{ local: string } | { source: string, imported: string } | { node: any, line: number }} ExportTarget
 * @typedef {{
 *   file: string,
 *   directives: string[],
 *   bindings: Map<string, Binding>,
 *   exports: Map<string, ExportTarget>,
 *   starExports: string[],
 *   ast: any,
 * }} Module
 */

/** @param {string} file @returns {Module | null} */
export function parseModule(file) {
  let code
  try {
    code = fs.readFileSync(file, 'utf8')
  } catch {
    return null
  }
  const isTs = /\.[cm]?tsx?$/.test(file)
  const isPlainTs = /\.[cm]?ts$/.test(file)
  let ast
  try {
    ast = parse(code, {
      sourceType: 'unambiguous',
      errorRecovery: true,
      allowReturnOutsideFunction: true,
      plugins: /** @type {any} */ ([
        ...(isTs ? ['typescript'] : []),
        // In a .ts file `<T>x` is a cast, so JSX has to stay off there.
        ...(isPlainTs ? [] : ['jsx']),
        'decorators-legacy',
        'explicitResourceManagement',
      ]),
    })
  } catch {
    return null
  }

  /** @type {Module} */
  const mod = {
    file,
    directives: directivesOf(ast.program),
    bindings: new Map(),
    exports: new Map(),
    starExports: [],
    ast,
  }
  for (const statement of ast.program.body) readTopLevel(mod, statement)
  return mod
}

/** @param {any} node */
export function directivesOf(node) {
  return (node?.directives ?? []).map((/** @type {any} */ d) => d.value.value)
}

/** @param {Module} mod @param {any} node */
function readTopLevel(mod, node) {
  switch (node.type) {
    case 'ImportDeclaration': {
      if (node.importKind === 'type') return
      for (const spec of node.specifiers) {
        if (spec.importKind === 'type') continue
        const imported =
          spec.type === 'ImportDefaultSpecifier'
            ? 'default'
            : spec.type === 'ImportNamespaceSpecifier'
              ? '*'
              : nameOf(spec.imported)
        mod.bindings.set(spec.local.name, {
          kind: 'import',
          source: node.source.value,
          imported,
          line: spec.loc.start.line,
        })
      }
      return
    }
    case 'ExportNamedDeclaration': {
      if (node.exportKind === 'type') return
      if (node.declaration) {
        readTopLevel(mod, node.declaration)
        for (const name of declaredNames(node.declaration)) mod.exports.set(name, { local: name })
      }
      for (const spec of node.specifiers) {
        if (spec.exportKind === 'type') continue
        if (spec.type === 'ExportNamespaceSpecifier') {
          mod.exports.set(nameOf(spec.exported), { source: node.source.value, imported: '*' })
        } else if (node.source) {
          mod.exports.set(nameOf(spec.exported), { source: node.source.value, imported: nameOf(spec.local) })
        } else {
          mod.exports.set(nameOf(spec.exported), { local: nameOf(spec.local) })
        }
      }
      return
    }
    case 'ExportAllDeclaration':
      if (node.exportKind !== 'type') mod.starExports.push(node.source.value)
      return
    case 'ExportDefaultDeclaration': {
      const d = node.declaration
      if (d.type === 'Identifier') mod.exports.set('default', { local: d.name })
      else {
        if (d.id) mod.bindings.set(d.id.name, { kind: 'local', node: d, line: d.loc.start.line, path: [] })
        mod.exports.set('default', { node: d, line: d.loc.start.line })
      }
      return
    }
    case 'FunctionDeclaration':
    case 'ClassDeclaration':
      if (node.id) mod.bindings.set(node.id.name, { kind: 'local', node, line: node.loc.start.line, path: [] })
      return
    case 'VariableDeclaration':
      for (const d of node.declarations) {
        for (const { name, keys } of patternNames(d.id)) {
          mod.bindings.set(name, { kind: 'local', node: d.init, line: d.loc.start.line, path: keys })
        }
      }
      return
    case 'TSEnumDeclaration':
      mod.bindings.set(node.id.name, { kind: 'local', node: null, line: node.loc.start.line, path: [] })
  }
}

/** @param {any} node */
function nameOf(node) {
  return node.type === 'StringLiteral' ? node.value : node.name
}

/** @param {any} decl @returns {string[]} */
function declaredNames(decl) {
  if (decl.type === 'VariableDeclaration') {
    return decl.declarations.flatMap((/** @type {any} */ d) => patternNames(d.id).map((p) => p.name))
  }
  return decl.id ? [decl.id.name] : []
}

/**
 * Names bound by a pattern, with the property path each one was taken from:
 * `{ auth, handlers: { GET } }` gives auth (path ["auth"]) and GET (path ["handlers", "GET"]).
 * @param {any} pattern @param {string[]} [keys]
 * @returns {{ name: string, keys: string[] }[]}
 */
export function patternNames(pattern, keys = []) {
  if (!pattern) return []
  switch (pattern.type) {
    case 'Identifier':
      return [{ name: pattern.name, keys }]
    case 'AssignmentPattern':
      return patternNames(pattern.left, keys)
    case 'RestElement':
      return patternNames(pattern.argument, keys)
    case 'ArrayPattern':
      return pattern.elements.flatMap((/** @type {any} */ e, /** @type {number} */ i) => patternNames(e, [...keys, String(i)]))
    case 'ObjectPattern':
      return pattern.properties.flatMap((/** @type {any} */ p) =>
        p.type === 'RestElement'
          ? patternNames(p.argument, keys)
          : patternNames(p.value, [...keys, p.computed ? '*' : nameOf(p.key)]),
      )
    case 'TSParameterProperty':
      return patternNames(pattern.parameter, keys)
    default:
      return []
  }
}

/** Reads a string, number or boolean literal export such as `export const dynamic = 'force-static'`.
 * @param {Module} mod @param {string} name @returns {{ value: string | number | boolean, line: number } | null} */
export function literalExport(mod, name) {
  const target = mod.exports.get(name)
  if (!target || !('local' in target)) return null
  const binding = mod.bindings.get(target.local)
  if (!binding || binding.kind !== 'local') return null
  const value = literalValue(binding.node)
  return value === undefined ? null : { value, line: binding.line }
}

/** @param {any} node @returns {string | number | boolean | undefined} */
export function literalValue(node) {
  node = unwrap(node)
  if (!node) return undefined
  if (['StringLiteral', 'NumericLiteral', 'BooleanLiteral'].includes(node.type)) return node.value
  if (node.type === 'TemplateLiteral' && node.expressions.length === 0) return node.quasis[0].value.cooked
  return undefined
}

/** Strips `as const`, `satisfies X`, `!` and parentheses. @param {any} node */
export function unwrap(node) {
  while (node && ['TSAsExpression', 'TSSatisfiesExpression', 'TSNonNullExpression', 'TSTypeAssertion', 'ParenthesizedExpression'].includes(node.type)) {
    node = node.expression
  }
  return node
}

export class ModuleGraph {
  /** @param {{ root: string, aliases: import('./project.js').Alias[] }} options */
  constructor({ root, aliases }) {
    this.root = root
    this.aliases = aliases
    /** @type {Map<string, Module | null>} */
    this.cache = new Map()
    /** @type {Map<string, string | null>} */
    this.resolved = new Map()
  }

  /** @param {string} file */
  load(file) {
    let mod = this.cache.get(file)
    if (mod === undefined) {
      mod = parseModule(file)
      this.cache.set(file, mod)
    }
    return mod
  }

  /** Resolves an import to a source file in this project, or null for npm packages and assets.
   * @param {string} from @param {string} source */
  resolve(from, source) {
    const key = `${path.dirname(from)}\0${source}`
    let hit = this.resolved.get(key)
    if (hit === undefined) {
      hit = this.#resolve(from, source)
      this.resolved.set(key, hit)
    }
    return hit
  }

  /** @param {string} from @param {string} source */
  #resolve(from, source) {
    if (source.startsWith('.') || source.startsWith('/')) return resolveFile(path.resolve(path.dirname(from), source))
    for (const alias of this.aliases) {
      const rest = alias.match(source)
      if (rest === null) continue
      for (const target of alias.targets) {
        const file = resolveFile(target.replace('*', rest))
        if (file) return file
      }
    }
    return this.#resolveWorkspacePackage(from, source)
  }

  /** Monorepo packages are symlinked into node_modules; follow those, but never real dependencies.
   * @param {string} from @param {string} source */
  #resolveWorkspacePackage(from, source) {
    const parts = source.split('/')
    const name = source.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]
    const sub = parts.slice(source.startsWith('@') ? 2 : 1).join('/')
    for (let dir = path.dirname(from); ; dir = path.dirname(dir)) {
      const link = path.join(dir, 'node_modules', name)
      if (fs.existsSync(link)) {
        const real = fs.realpathSync(link)
        if (real.split(path.sep).includes('node_modules')) return null
        const pkg = readJson(path.join(real, 'package.json')) ?? {}
        const entry = exportTarget(pkg.exports, sub ? `./${sub}` : '.')
        /** @type {(string | false | null | undefined)[]} */
        const candidates = [entry, sub && `src/${sub}`, sub, !sub && pkg.module, !sub && pkg.main, !sub && 'src/index', !sub && 'index']
        for (const c of candidates) {
          const file = c && resolveFile(path.join(real, c))
          if (file) return file
        }
        return null
      }
      if (dir === path.dirname(dir)) return null
    }
  }

  /**
   * Follows re-exports until it reaches the declaration.
   * @param {string} file @param {string} name @param {Set<string>} [seen]
   * @returns {{ mod: Module, node: any, line: number, path: string[], name: string } | { external: string, imported: string } | null}
   */
  findExport(file, name, seen = new Set()) {
    const key = `${file}\0${name}`
    if (seen.has(key)) return null
    seen.add(key)
    const mod = this.load(file)
    if (!mod) return null
    const target = mod.exports.get(name)
    if (target) {
      if ('node' in target) return { mod, node: target.node, line: target.line, path: [], name }
      if ('local' in target) return this.findBinding(mod, target.local, seen)
      return this.#follow(mod, target.source, target.imported, seen)
    }
    if (name === 'default') return null
    for (const source of mod.starExports) {
      const found = this.#follow(mod, source, name, seen)
      if (found && !('external' in found)) return found
    }
    return null
  }

  /** @param {Module} mod @param {string} name @param {Set<string>} [seen] @returns {ReturnType<ModuleGraph['findExport']>} */
  findBinding(mod, name, seen = new Set()) {
    const binding = mod.bindings.get(name)
    if (!binding) return null
    if (binding.kind === 'local') return { mod, node: binding.node, line: binding.line, path: binding.path, name }
    return this.#follow(mod, binding.source, binding.imported, seen)
  }

  /** @param {Module} mod @param {string} source @param {string} imported @param {Set<string>} seen @returns {ReturnType<ModuleGraph['findExport']>} */
  #follow(mod, source, imported, seen) {
    const file = this.resolve(mod.file, source)
    if (!file) return { external: source, imported }
    if (imported === '*') return null
    return this.findExport(file, imported, seen)
  }
}

/** @param {any} exports @param {string} key @returns {string | null | undefined} */
function exportTarget(exports, key) {
  /** @param {any} value @returns {string | null} */
  const pick = (value) => {
    if (typeof value === 'string') return value
    if (!value || typeof value !== 'object') return null
    for (const condition of ['react-server', 'source', 'import', 'node', 'default', 'require']) {
      const hit = pick(value[condition])
      if (hit) return hit
    }
    return null
  }
  if (!exports) return null
  if (typeof exports === 'string') return key === '.' ? exports : null
  if (exports[key]) return pick(exports[key])
  if (key === '.' && !Object.keys(exports).some((k) => k.startsWith('.'))) return pick(exports)
  for (const [pattern, value] of Object.entries(exports)) {
    const star = pattern.indexOf('*')
    if (star < 0 || !key.startsWith(pattern.slice(0, star)) || !key.endsWith(pattern.slice(star + 1))) continue
    return pick(value)?.replace('*', key.slice(star, key.length - (pattern.length - star - 1)))
  }
  return null
}

/** @param {string} base @returns {string | null} */
export function resolveFile(base) {
  const isFile = (/** @type {string} */ f) => fs.statSync(f, { throwIfNoEntry: false })?.isFile() ?? false
  if (SOURCE_EXTENSIONS.includes(path.extname(base))) {
    if (isFile(base)) return base
    // `import './x.js'` that really means ./x.ts
    const stem = base.slice(0, -path.extname(base).length)
    for (const ext of ['.ts', '.tsx', '.mts', '.cts']) if (isFile(stem + ext)) return stem + ext
  }
  for (const ext of SOURCE_EXTENSIONS) if (isFile(base + ext)) return base + ext
  for (const ext of SOURCE_EXTENSIONS) if (isFile(path.join(base, `index${ext}`))) return path.join(base, `index${ext}`)
  return null
}

/** @param {string} file @returns {any} */
export function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}
