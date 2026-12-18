import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import vm from 'node:vm'
import { buildClientBundle } from '../scripts/client-bundle.mjs'

function fixture(action) {
  const directory = mkdtempSync(join(tmpdir(), 'um-client-bundle-'))
  try { action(directory) } finally {
    assert.ok(resolve(directory).startsWith(resolve(tmpdir())))
    rmSync(directory, { recursive: true, force: true })
  }
}

function execute(bundle) {
  let plugin
  const platformRequire = name => {
    if (name === 'react') return {}
    throw new Error('Test platform does not supply: ' + name)
  }
  vm.runInNewContext(bundle, {
    window: { __ModuleLoader__: { load: entry => { plugin = entry.factory(platformRequire) } } },
  })
  return plugin
}

test('local modules survive quote and whitespace changes without source replacements', () => fixture(directory => {
  mkdirSync(join(directory, 'nested'))
  writeFileSync(join(directory, 'index.js'), 'module.exports = require ( "./nested/entry.cjs" )')
  writeFileSync(join(directory, 'nested/entry.cjs'), "module.exports = require( '../value.cjs' ) + 1")
  writeFileSync(join(directory, 'value.cjs'), 'module.exports = 41')
  assert.equal(execute(buildClientBundle(directory, 'test-plugin')), 42)
}))

test('missing local modules fail during build', () => fixture(directory => {
  writeFileSync(join(directory, 'index.js'), 'module.exports = require("./missing.cjs")')
  assert.throws(() => buildClientBundle(directory, 'test-plugin'), /missing local module/)
}))

test('the generated production bundle loads the real plugin entry and split components', () => {
  const bundle = readFileSync(new URL('../client/bundle.js', import.meta.url), 'utf8')
  const plugin = execute(bundle)
  assert.equal(plugin.name, '@weibaohui/user-management')
  assert.equal(typeof plugin.apply, 'function')
})
