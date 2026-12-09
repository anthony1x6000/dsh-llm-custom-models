/**
 * Manifest and bundle-resource checks: the patch composes the row and gates
 * llm-pi-ai on this plugin's catalog service, and every shipped resource
 * exists and stays inside its documented limits.
 */
import assert from 'node:assert/strict'
import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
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

test('the manifest states the DSH runtime it is built for', () => {
  // The plugin manager blocks an install when engines.dsh rejects the runtime;
  // without a range it silently installs where activation ordering changed.
  const manifest = JSON.parse(read('package.json'))
  assert.equal(manifest.engines.dsh, '>=0.2.2-rc.5 <0.3.0')
  assert.equal(typeof manifest.engines.node, 'string')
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
  assert.match(icon, /viewBox="0 0 36 36"/)
  assert.match(icon, /width="36" height="36"/)
  // Plugin Manager draws the tile; artwork must not ship its own background.
  assert.equal(/<rect[^>]*x="0"[^>]*y="0"/.test(icon), false)
  assert.match(icon, /role="img"/)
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

test('the declared runtime range accepts this Harness and rejects the next minor', { skip: process.env.DSH_INSTALL_DIR === undefined && 'DSH_INSTALL_DIR is not set' }, async () => {
  const { evaluatePluginCompatibility } = await import(
    pathToFileURL(join(process.env.DSH_INSTALL_DIR, '..', 'dsh-app-boot', 'lib', 'index.js')).href
  )
  const manifest = JSON.parse(read('package.json'))
  assert.equal(evaluatePluginCompatibility(manifest, {}, '0.2.2-rc.5'), undefined, 'the current runtime is accepted')
  assert.deepEqual(
    evaluatePluginCompatibility({ ...manifest, engines: { ...manifest.engines } }, {}, '0.3.0')?.requirements,
    { 'engines.dsh': '>=0.2.2-rc.5 <0.3.0' },
  )
})
