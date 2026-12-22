import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { whyMismatch } from '../src/index.js'
import { misplaced } from '../src/nesting.js'

const cases = fileURLToPath(new URL('./fixtures/cases', import.meta.url))
const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url))
const truth = JSON.parse(readFileSync(new URL('./fixtures/truth.json', import.meta.url), 'utf8')).mismatch

/** @param {string} view @param {Record<string, string>} [more] */
function check(view, more = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'why-mismatch-'))
  for (const [name, text] of Object.entries({ 'package.json': '{"name":"x"}', 'app/page.jsx': "import V from '../view'\nexport default () => <V />", 'view.jsx': `'use client'\n${view}`, ...more })) {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true })
    writeFileSync(path.join(dir, name), text)
  }
  return whyMismatch(dir).findings
}

test('agrees with React about every case', () => {
  // truth.json holds what the browser console said: a Next.js server on UTC, and a German browser in Karachi.
  const found = whyMismatch(cases).findings.filter((f) => !f.unlikely)
  const files = new Set(found.map((f) => (f.file === 'lib.js' ? 'helper' : f.file.split('/')[1])))
  assert.deepEqual(Object.fromEntries(Object.keys(truth).map((name) => [name, files.has(name)])), truth)
})

test('points at the line in a helper, and at the component that uses it', () => {
  const f = whyMismatch(cases).findings.find((x) => x.file === 'lib.js')
  assert.equal(f?.line, 1)
  assert.equal(f?.component, 'C')
})

test('follows hooks, memo and callbacks that run while rendering', () => {
  assert.equal(check("import { useMemo } from 'react'\nexport default function V() { const x = useMemo(() => Math.random(), []); return <p>{x}</p> }").length, 1)
  assert.equal(check('export default function V({ all }) { return <ul>{all.map((d) => <li>{d.toLocaleDateString()}</li>)}</ul> }').length, 1)
  assert.equal(check("import { memo } from 'react'\nconst V = memo(() => <p>{Math.random()}</p>)\nexport default V").length, 1)
  assert.equal(check("import { useNow } from './now'\nexport default function V() { return <p>{useNow()}</p> }", { 'now.js': 'export function useNow() { return new Date().toISOString() }' }).length, 1)
  assert.equal(check("import { useCallback } from 'react'\nexport default function V() { const f = useCallback(() => Math.random(), []); return <p onClick={f}>x</p> }").length, 0)
})

test('knows the ways to wait for the browser', () => {
  const head = "import { useEffect, useState } from 'react'\nexport default function V() { const [ready, setReady] = useState(false); useEffect(() => { setReady(true) }, []); "
  assert.equal(check(`${head}return <p>{ready && Math.random()}</p> }`).length, 0)
  assert.equal(check(`${head}return <p>{ready ? Math.random() : 'soon'}</p> }`).length, 0)
  assert.equal(check(`${head}return <p>{ready ? 'now' : Math.random()}</p> }`).length, 1)
  assert.equal(check(`${head}return <p>{!ready ? 'soon' : Math.random()}</p> }`).length, 0)
})

test('a clock that is only compared is set apart', () => {
  assert.equal(check("export default function V({ end }) { const now = Date.now(); const over = now > end; return <p>{over ? 'over' : 'open'}</p> }")[0].unlikely, true)
  assert.equal(check('export default function V({ end }) { const left = Math.round((end - Date.now()) / 1000); return <p>{left}</p> }')[0].unlikely, undefined)
})

test('HTML that may and may not be nested', () => {
  assert.ok(misplaced('div', ['div', 'p', 'span']))
  assert.ok(misplaced('a', ['a', 'div']))
  assert.ok(misplaced('tr', ['table']))
  assert.ok(misplaced('td', ['div']))
  assert.equal(misplaced('span', ['p']), null)
  assert.equal(misplaced('div', ['p', 'object']), null)
  assert.equal(misplaced('p', ['table', 'tbody', 'tr', 'td']), null)
  assert.equal(misplaced('tr', ['table', 'tbody']), null)
  assert.equal(misplaced('td', []), null)
})

test('the command line', () => {
  const run = (/** @type {string[]} */ ...args) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' })
  assert.match(run(cases).stdout, /app\/clock\/view\.jsx:2/)
  assert.equal(run(cases, '--strict').status, 1)
  assert.equal(run(cases, '--strict', '--only', 'app/ok-key/view.jsx').status, 0)
  assert.equal(run('/nowhere').status, 2)
})
