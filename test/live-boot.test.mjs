/**
 * Live seam test: mount the real `dsh-llm`, `dsh-llm-pi-ai`, and this plugin in
 * one process and ask the real LLM service for the model.
 *
 * This is the only test that exercises the bundle's activation contract: the
 * llm-pi-ai row is created first and declares the catalog service as a required
 * injection, so it must stay pending until this plugin has described the
 * catalog. The same run also proves the plugin mutates the exact pi-ai catalog
 * instance llm-pi-ai reads.
 *
 * Skipped when DSH_INSTALL_DIR is absent: the fixture needs the installation's
 * packages to resolve.
 */
import assert from 'node:assert/strict'
import { cpSync, mkdirSync, rmSync, symlinkSync, writeFileSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { after, test } from 'node:test'

const installDir = process.env.DSH_INSTALL_DIR
const modulesRoot = installDir === undefined ? undefined : join(installDir, '..', '..')
const packageRoot = join(import.meta.dirname, '..')
const fixture = join(packageRoot, '.tmp', 'live-boot')

/** Throwaway package scope whose node_modules mirrors a profile's. */
function buildFixture() {
  rmSync(fixture, { recursive: true, force: true })
  const plugins = join(fixture, 'node_modules')
  mkdirSync(join(plugins, '@deepseek-ai'), { recursive: true })
  mkdirSync(join(plugins, '@earendil-works'), { recursive: true })
  const link = (name, target) => symlinkSync(realpathSync(target), join(plugins, name), 'dir')
  link('@deepseek-ai/dsh-llm', join(modulesRoot, '@deepseek-ai', 'dsh-llm'))
  link('@deepseek-ai/dsh-llm-pi-ai', join(modulesRoot, '@deepseek-ai', 'dsh-llm-pi-ai'))
  link('@earendil-works/pi-ai', join(modulesRoot, '@earendil-works', 'pi-ai'))
  const plugin = join(plugins, 'dsh-llm-custom-models')
  mkdirSync(plugin, { recursive: true })
  for (const file of ['index.js', 'package.json', 'cordis.patch.yml', 'lib', 'locale', 'icon.svg']) {
    cpSync(join(packageRoot, file), join(plugin, file), { recursive: true })
  }
  writeFileSync(join(fixture, 'package.json'), JSON.stringify({ name: 'live-boot-fixture', private: true, type: 'module' }))
  return fixture
}

/** A fresh Cordis context with a loader, as the Harness boots one. */
async function bootLoader() {
  const { Context } = await import(pathToFileURL(join(modulesRoot, '@deepseek-ai', 'cordis', 'lib', 'index.js')).href)
  const { default: Loader } = await import(pathToFileURL(join(modulesRoot, '@deepseek-ai', 'cordis-plugin-loader', 'lib', 'index.js')).href)
  const ctx = new Context()
  await ctx.plugin(Loader, { baseUrl: new URL('./', pathToFileURL(join(fixture, 'package.json'))).href })
  return { ctx, loader: ctx.loader }
}

/** One llm-pi-ai route whose single model the installed catalog does not describe. */
const routeConfig = {
  providers: {
    'opencode-go': {
      apiKeyEnv: 'OPENCODE_GO_API_KEY',
      models: [{ id: 'muse-ember-1.1-free' }],
    },
  },
}

process.env.OPENCODE_GO_API_KEY = 'live-boot-fixture-key'

after(() => rmSync(fixture, { recursive: true, force: true }))

test('the real seam refuses the model while the plugin is absent', { skip: modulesRoot === undefined && 'DSH_INSTALL_DIR is not set' }, async () => {
  buildFixture()
  const { ctx, loader } = await bootLoader()
  // No gate here: without the plugin there is no catalog service to wait for.
  await loader.create({ id: 'llm', name: '@deepseek-ai/dsh-llm' })
  await loader.create({ id: 'llm-pi-ai', name: '@deepseek-ai/dsh-llm-pi-ai', config: routeConfig })
  await loader.await()

  assert.deepEqual(await ctx.llm.listModels('opencode-go'), [], 'the route serves no model it cannot resolve')
  await assert.rejects(
    () => ctx.llm.resolveModelInfo('opencode-go', 'muse-ember-1.1-free'),
    /needs an api/,
  )
})

test('the plugin row created last still gates llm-pi-ai and serves the model', { skip: modulesRoot === undefined && 'DSH_INSTALL_DIR is not set' }, async () => {
  const { ctx, loader } = await bootLoader()
  // Production shape, worst case order: llm-pi-ai first, the catalog plugin last.
  await loader.create({ id: 'llm', name: '@deepseek-ai/dsh-llm' })
  await loader.create({
    id: 'llm-pi-ai',
    name: '@deepseek-ai/dsh-llm-pi-ai',
    inject: ['customModelCatalog'],
    config: routeConfig,
  })
  await loader.create({ id: 'llm-custom-models', name: 'dsh-llm-custom-models' })
  await loader.await()

  const listed = (await ctx.llm.listModels('opencode-go')).map(({ id }) => id)
  assert.ok(listed.includes('muse-ember-1.1-free'), `listed models were ${listed.join(', ')}`)
  const info = await ctx.llm.resolveModelInfo('opencode-go', 'muse-ember-1.1-free')
  assert.equal(info.name, 'Muse Ember 1.1 Free')
  assert.equal(info.context.contextWindow, 1_048_576)
  assert.deepEqual(info.inputModalities, ['text', 'image'])
  assert.ok(info.reasoning?.efforts.some(({ id }) => id === 'high'), 'reasoning levels came from the descriptor')
})
