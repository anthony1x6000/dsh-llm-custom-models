/**
 * Live seam tests: mount the real `dsh-llm`, `dsh-llm-pi-ai`, and this plugin in
 * one process and ask the real LLM service for the model.
 *
 * These are the only tests that exercise the bundle's activation contract: the
 * llm-pi-ai row is created first and declares the catalog service as a required
 * injection, so it must stay pending until this plugin has described the
 * catalog. The same run also proves the plugin mutates the exact pi-ai catalog
 * instance llm-pi-ai reads.
 *
 * Two install shapes are covered. A profile install copies the bundle into the
 * profile's node_modules. An install from a local directory links the checkout
 * instead, and that linked tree has no pi-ai of its own: the Harness routes its
 * bare specifiers to the installation only for peer dependencies, so catalog
 * discovery must work by file URL there too.
 *
 * Skipped when DSH_INSTALL_DIR is absent: the fixture needs the installation's
 * packages to resolve.
 */
import assert from 'node:assert/strict'
import { cpSync, mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { after, test } from 'node:test'

const installDir = process.env.DSH_INSTALL_DIR
const modulesRoot = installDir === undefined ? undefined : join(installDir, '..', '..')
const packageRoot = join(import.meta.dirname, '..')
const copied = join(packageRoot, '.tmp', 'live-boot-copied')
const linked = join(packageRoot, '.tmp', 'live-boot-linked')

/**
 * Throwaway package scope whose node_modules mirrors a profile's.
 * @param fixture - directory to build.
 * @param mode - copy the bundle into node_modules, or link the checkout.
 * @returns the fixture directory.
 */
function buildFixture(fixture, mode) {
  rmSync(fixture, { recursive: true, force: true })
  const plugins = join(fixture, 'node_modules')
  mkdirSync(join(plugins, '@deepseek-ai'), { recursive: true })
  mkdirSync(join(plugins, '@earendil-works'), { recursive: true })
  const link = (name, target) => symlinkSync(realpathSync(target), join(plugins, name), 'dir')
  link('@deepseek-ai/dsh-llm', join(modulesRoot, '@deepseek-ai', 'dsh-llm'))
  link('@deepseek-ai/dsh-llm-pi-ai', join(modulesRoot, '@deepseek-ai', 'dsh-llm-pi-ai'))
  link('@earendil-works/pi-ai', join(modulesRoot, '@earendil-works', 'pi-ai'))
  const plugin = join(plugins, 'dsh-llm-custom-models')
  if (mode === 'linked') {
    symlinkSync(realpathSync(packageRoot), plugin, 'dir')
  } else {
    mkdirSync(plugin, { recursive: true })
    for (const file of ['index.js', 'package.json', 'cordis.patch.yml', 'lib', 'locale', 'icon.svg']) {
      cpSync(join(packageRoot, file), join(plugin, file), { recursive: true })
    }
  }
  writeFileSync(join(fixture, 'package.json'), JSON.stringify({ name: 'live-boot-fixture', private: true, type: 'module' }))
  return fixture
}

/**
 * A fresh Cordis context with a loader, as the Harness boots one.
 * @param fixture - package scope the loader resolves rows in.
 */
async function bootLoader(fixture) {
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
      models: [{ id: 'muse-ember-1.2-free' }],
    },
  },
}

/** How a user describes a model newer than the installed pi-ai catalog. */
const describeConfig = {
  providers: {
    'opencode-go': {
      api: 'openai-responses',
      baseUrl: 'https://opencode.ai/inference/go/openai/v1',
      input: ['text', 'image'],
      reasoning: true,
      thinkingLevelMap: { off: null, minimal: 'minimal', low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: 'max' },
      contextWindow: 1_048_576,
      maxTokens: 270_000,
      models: { 'muse-ember-1.2-free': { name: 'Muse Ember 1.2 Free' } },
    },
  },
}

process.env.OPENCODE_GO_API_KEY = 'live-boot-fixture-key'

after(() => {
  for (const fixture of [copied, linked]) rmSync(fixture, { recursive: true, force: true })
})

/** Mount llm, then llm-pi-ai gated on the catalog service, then the plugin row. */
async function bootProductionShape(fixture) {
  const { ctx, loader } = await bootLoader(fixture)
  // Production shape, worst case order: llm-pi-ai first, the catalog plugin last.
  await loader.create({ id: 'llm', name: '@deepseek-ai/dsh-llm' })
  await loader.create({
    id: 'llm-pi-ai',
    name: '@deepseek-ai/dsh-llm-pi-ai',
    inject: ['customModelCatalog'],
    config: routeConfig,
  })
  await loader.create({ id: 'llm-custom-models', name: 'dsh-llm-custom-models', config: describeConfig })
  await loader.await()
  return ctx
}

/** The route serves the model this plugin described, with its real metadata. */
async function assertServesDescribedModel(ctx) {
  const listed = (await ctx.llm.listModels('opencode-go')).map(({ id }) => id)
  assert.ok(listed.includes('muse-ember-1.2-free'), `listed models were ${listed.join(', ')}`)
  const info = await ctx.llm.resolveModelInfo('opencode-go', 'muse-ember-1.2-free')
  assert.equal(info.name, 'Muse Ember 1.2 Free')
  assert.equal(info.context.contextWindow, 1_048_576)
  assert.deepEqual(info.inputModalities, ['text', 'image'])
  assert.ok(info.reasoning?.efforts.some(({ id }) => id === 'high'), 'reasoning levels came from the descriptor')
}

test('the real seam refuses the model while the plugin is absent', { skip: modulesRoot === undefined && 'DSH_INSTALL_DIR is not set' }, async () => {
  buildFixture(copied, 'copied')
  const { ctx, loader } = await bootLoader(copied)
  // No gate here: without the plugin there is no catalog service to wait for.
  await loader.create({ id: 'llm', name: '@deepseek-ai/dsh-llm' })
  await loader.create({ id: 'llm-pi-ai', name: '@deepseek-ai/dsh-llm-pi-ai', config: routeConfig })
  await loader.await()

  assert.deepEqual(await ctx.llm.listModels('opencode-go'), [], 'the route serves no model it cannot resolve')
  await assert.rejects(
    () => ctx.llm.resolveModelInfo('opencode-go', 'muse-ember-1.2-free'),
    /cannot serve model/,
  )
})

test('the plugin row created last still gates llm-pi-ai and serves the model', { skip: modulesRoot === undefined && 'DSH_INSTALL_DIR is not set' }, async () => {
  const ctx = await bootProductionShape(buildFixture(copied, 'copied'))
  await assertServesDescribedModel(ctx)
})

test('a linked checkout serves the model without a bare pi-ai import', { skip: modulesRoot === undefined && 'DSH_INSTALL_DIR is not set' }, async () => {
  buildFixture(linked, 'linked')
  const installed = join(linked, 'node_modules', 'dsh-llm-custom-models')
  assert.notEqual(realpathSync(installed), installed, 'the fixture must link, not copy, the bundle')
  assert.equal(realpathSync(installed), realpathSync(packageRoot))
  const ctx = await bootProductionShape(linked)
  await assertServesDescribedModel(ctx)
})
