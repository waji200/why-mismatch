#!/usr/bin/env node
import { parseArgs } from 'node:util'
import { UsageError, sourceLine, whyMismatch } from './index.js'

const HELP = `
  why-mismatch [folder]    the lines that render one thing on the server and another in the browser

  --only <file>            leave out findings in other files
  --all                    also clocks that are only compared, like Date.now() > deadline
  --strict                 exit with 1 when it finds something
  --json                   the result as JSON
`
const color = Boolean(process.env.FORCE_COLOR) || (process.stdout.isTTY && !process.env.NO_COLOR)
const paint = (/** @type {number} */ a, /** @type {number} */ b) => (/** @type {string | number} */ s) => (color ? `\x1b[${a}m${s}\x1b[${b}m` : String(s))
const bold = paint(1, 22), dim = paint(2, 22), red = paint(31, 39), yellow = paint(33, 39), green = paint(32, 39), cyan = paint(36, 39)

/** @type {[string[], (s: string) => string, string][]} */
const GROUPS = [
  [['clock', 'random', 'browser'], red, 'Different every time'],
  [['locale', 'timezone'], yellow, 'Different for visitors in another country'],
  [['nesting'], red, 'HTML that the browser rearranges'],
]

try {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { only: { type: 'string' }, all: { type: 'boolean' }, strict: { type: 'boolean' }, json: { type: 'boolean' }, help: { type: 'boolean', short: 'h' } } })
  if (values.help) console.log(HELP)
  else {
    const report = whyMismatch(positionals[0] ?? '.')
    const unlikely = values.all ? 0 : report.findings.filter((f) => f.unlikely).length
    if (!values.all) report.findings = report.findings.filter((f) => !f.unlikely)
    if (values.only) report.findings = report.findings.filter((f) => f.file === values.only?.replace(/^\.\//, ''))
    console.log(values.json ? JSON.stringify(report, null, 2) : render(report, unlikely))
    if (values.strict && report.findings.length) process.exitCode = 1
  }
} catch (error) {
  if (!(error instanceof UsageError) && !/** @type {any} */ (error)?.code?.startsWith?.('ERR_PARSE_ARGS')) throw error
  console.error(`\n  ${/** @type {Error} */ (error).message}\n`)
  process.exitCode = 2
}

/** @param {import('./index.js').Report} r @param {number} unlikely */
function render(r, unlikely) {
  const out = ['', `  ${bold(r.name)}  ${r.files} file${r.files === 1 ? ' is' : 's are'} rendered on the server and again in the browser`, '']
  for (const [kinds, tint, title] of GROUPS) {
    const found = r.findings.filter((f) => kinds.includes(f.kind))
    if (!found.length) continue
    out.push(`  ${tint(bold(title))}`, '')
    for (const f of found) {
      out.push(`  ${tint('●')} ${bold(`${f.file}:${f.line}`)}${f.component ? dim(`  in <${f.component}>`) : ''}`)
      const code = sourceLine(r.root, f)
      out.push(`    ${cyan(code.length > 84 ? `${code.slice(0, 83)}…` : code)}`, `    ${f.what}`)
    }
    out.push('')
    for (const fix of new Set(found.map((f) => f.fix))) out.push(`    ${green('fix')} ${fix}`)
    out.push('')
  }
  if (!r.findings.length) out.push(`  ${green('✓')} Nothing that I can see. Browser extensions that change the page can cause this error too.`, '')
  if (unlikely) out.push(dim(`  ${unlikely} more only compare${unlikely === 1 ? 's' : ''} the clock with something, which nearly always agrees. --all shows ${unlikely === 1 ? 'it' : 'them'}.`), '')
  return out.join('\n')
}
