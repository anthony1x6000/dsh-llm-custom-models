/**
 * Manifest and bundle-resource checks: the patch composes the row and gates
 * llm-pi-ai on this plugin's catalog service, and every shipped resource
 * exists and stays inside its documented limits.
 */
import assert from 'node:assert/strict'
import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

const root = join(import.meta.dirname, '..')
const read = (file) => readFileSync(join(root, file), 'utf8')

test('package.json is a Host-only bundle manifest', () => {
  const manifest = JSON.parse(read('package.json'))
  assert.equal(manifest.type, 'module')
  assert.equal(manifest.exports['.'], './index.js')
  assert.equal(manifest.exports['./icon'], './icon.svg')
  assert.ok(manifest.exports['./locale/*.json'])
  assert.equal(manifest.dsh.bundle.patch, './cordis.patch.yml')
  for (const file of ['index.js', 'lib', 'cordis.patch.yml', 'locale/*.json', 'icon.svg', 'docs', 'README.md']) {
    assert.ok(manifest.files.includes(file), `files must ship ${file}`)
  }
})

test('the patch inserts the plugin row and gates llm-pi-ai on its service', () => {
  const patch = read('cordis.patch.yml')
  assert.match(patch, /- insert:/)
  assert.match(patch, /id: llm-custom-models/)
  assert.match(patch, /name: 'dsh-llm-custom-models'/)
  assert.match(patch, /id: llm-pi-ai/)
  const gate = patch.slice(patch.indexOf('id: llm-pi-ai'))
  assert.match(gate, /inject:/)
  assert.match(gate, /customModelCatalog/)
})

test('the locale carries plugin-manager metadata in sentence case', () => {
  const locale = JSON.parse(read('locale/en.json'))
  assert.equal(typeof locale.meta.title, 'string')
  assert.ok(locale.meta.title.trim().length > 3)
  assert.equal(typeof locale.meta.description, 'string')
  assert.ok(locale.meta.description.trim().length > 40)
  assert.equal(locale.meta.title[0], locale.meta.title[0].toUpperCase())
})

test('the icon is a small, script-free SVG inside the package', () => {
  const icon = read('icon.svg')
  assert.match(icon.trimStart(), /^<svg\b/)
  assert.match(icon, /viewBox="0 0 64 64"/)
  assert.equal(/<script/i.test(icon), false)
  assert.ok(statSync(join(root, 'icon.svg')).size < 256 * 1024)
})

test('the entry point exports the Host plugin shape', async () => {
  // index.js is loaded for its export shape only; its imports are resolved by
  // the Harness at runtime, which a bare checkout cannot provide.
  const source = read('index.js')
  assert.match(source, /export const name = 'llm-custom-models'/)
  assert.match(source, /export async function apply\(ctx, config = \{\}\)/)
  assert.equal(/export const Config/.test(source), false, 'no Config schema: a rejected row must not gate llm-pi-ai')
})
