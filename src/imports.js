/**
 * @typedef {{ source: string, line: number, lazy: boolean, names: string[] }} Import
 */

const SKIP = new Set(['loc', 'start', 'end', 'extra', 'leadingComments', 'trailingComments', 'innerComments', 'typeAnnotation', 'typeParameters', 'returnType'])

/** Visit every node of a syntax tree. Return false from the visitor to stay out of a branch. @param {any} node @param {(node: any) => boolean | void} visit */
export function walk(node, visit) {
  if (!node || typeof node.type !== 'string') return
  if (visit(node) === false) return
  for (const key of Object.keys(node)) {
    if (SKIP.has(key)) continue
    const value = node[key]
    if (Array.isArray(value)) for (const child of value) walk(child, visit)
    else if (value && typeof value === 'object') walk(value, visit)
  }
}

/** Everything a module pulls in when it runs. Imports of types don't count. @param {import('./modules.js').Module} mod @returns {Import[]} */
export function importsOf(mod) {
  /** @type {Import[]} */
  const out = []
  const add = (/** @type {any} */ node, /** @type {string} */ source, lazy = false, /** @type {string[]} */ names = []) => out.push({ source, line: node.loc.start.line, lazy, names })
  walk(mod.ast.program, (node) => {
    if (node.type === 'ImportDeclaration') {
      const real = node.specifiers.filter((/** @type {any} */ s) => s.importKind !== 'type')
      if (node.importKind !== 'type' && (real.length || !node.specifiers.length)) {
        add(node, node.source.value, false, real.map((/** @type {any} */ s) => (s.type === 'ImportDefaultSpecifier' ? 'default' : s.type === 'ImportNamespaceSpecifier' ? '*' : s.imported.name ?? s.imported.value)))
      }
      return false
    }
    if ((node.type === 'ExportNamedDeclaration' || node.type === 'ExportAllDeclaration') && node.source) {
      if (node.exportKind !== 'type' && !(node.specifiers?.length && node.specifiers.every((/** @type {any} */ s) => s.exportKind === 'type'))) add(node, node.source.value, false, ['*'])
      return false
    }
    const lazy = node.type === 'ImportExpression' ? node.source : node.type === 'CallExpression' && node.callee.type === 'Import' ? node.arguments[0] : null
    if (lazy?.type === 'StringLiteral') add(node, lazy.value, true)
    if (node.type === 'CallExpression' && node.callee.type === 'Identifier' && node.callee.name === 'require' && node.arguments[0]?.type === 'StringLiteral') add(node, node.arguments[0].value)
  })
  return out
}

/** @scope/name/file → @scope/name @param {string} source */
export const packageName = (source) => source.split('/').slice(0, source.startsWith('@') ? 2 : 1).join('/')
