/**
 * Integration checks against the installed DeepSeek Harness: the real
 * llm-pi-ai resolver must refuse an undescribed model, accept it once the
 * plugin has described it, and keep serving the route's own models.
 *
 * Skipped when DSH_INSTALL_DIR is absent (a plain checkout has no installation
 * to test against).
 */
import assert from 'node:assert/strict'
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { test } from 'node:test'

import { injectAdditions, planAdditions } from '../lib/catalog.js'

/** Node modules root of the running installation, or undefined. */
function modulesRoot() {
  const installDir = process.env.DSH_INSTALL_DIR
  if (installDir === undefined || installDir.length === 0) return undefined
  return join(installDir, '..', '..')
}

const root = modulesRoot()

/** Import the real resolver from a copy outside node_modules (type stripping is refused there). */
async function loadInstalledResolver() {
  const source = readFileSync(join(root, '@deepseek-ai/dsh-llm-pi-ai', 'src', 'catalog.ts'), 'utf8')
  const piAiAll = pathToFileURL(join(root, '@earendil-works/pi-ai', 'dist', 'providers', 'all.js')).href
  const rewritten = source.replaceAll('\'@earendil-works/pi-ai/providers/all\'', `'${piAiAll}'`)
  assert.notEqual(rewritten, source, 'the resolver source must import pi-ai providers')
  const scratch = join(import.meta.dirname, '..', '.tmp')
  mkdirSync(scratch, { recursive: true })
  const copy = join(scratch, 'installed-catalog.ts')
  writeFileSync(copy, rewritten)
  return import(pathToFileURL(copy).href)
}

/** The pi-ai pieces the real resolver reads, plus the mutable generated catalog. */
async function loadPiAi() {
  const all = await import(pathToFileURL(join(root, '@earendil-works', 'pi-ai', 'dist', 'providers', 'all.js')).href)
  const generated = await import(pathToFileURL(join(root, '@earendil-works', 'pi-ai', 'dist', 'models.generated.js')).href)
  return { all, models: generated.MODELS }
}

/** Route request facts llm-pi-ai supplies; mirrors its defaults. */
function request(overrides) {
  return {
    provider: 'opencode-go',
    defaultInput: ['text'],
    defaultContextWindow: 1_000_000,
    defaultMaxTokens: 128_000,
    ...overrides,
  }
}

test('an undescribed model is refused exactly as reported', { skip: root === undefined && 'DSH_INSTALL_DIR is not set' }, async () => {
  const { resolveRouteModels } = await loadInstalledResolver()
  await loadPiAi()
  assert.throws(
    () => resolveRouteModels(request({ models: [{ id: 'muse-ember-1.2-free' }] })),
    (error) => {
      assert.match(error.message, /llm-pi-ai: provider "opencode-go" cannot serve model "muse-ember-1.2-free"/)
      assert.match(error.message, /add the model through a custom model API/)
      return true
    },
  )
})

/** A model newer than the installed pi-ai catalog, described the way a user would add it. */
const DESCRIBED_CONFIG = {
  builtins: false,
  providers: {
    'opencode-go': {
      api: 'openai-responses',
      baseUrl: 'https://opencode.ai/inference/go/openai/v1',
      input: ['text', 'image'],
      reasoning: true,
      thinkingLevelMap: { off: null, minimal: 'minimal', low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: 'max' },
      compat: { sessionAffinityFormat: 'openai-nosession' },
      contextWindow: 1_048_576,
      maxTokens: 270_000,
      models: { 'muse-ember-1.2-free': { name: 'Muse Ember 1.2 Free' } },
    },
  },
}

test('describing the model makes the real resolver serve it on the same route', { skip: root === undefined && 'DSH_INSTALL_DIR is not set' }, async () => {
  const { resolveRouteModels } = await loadInstalledResolver()
  const { all, models } = await loadPiAi()
  const installed = {
    providerIds: () => ['opencode-go'],
    models: (provider) => all.getBuiltinModels(provider),
  }
  const plan = planAdditions({ config: DESCRIBED_CONFIG, installed })
  assert.deepEqual(plan.errors, [])
  injectAdditions(models, plan)

  const resolved = resolveRouteModels(request({ models: [{ id: 'muse-ember-1.2-free' }] }))
  const muse = resolved.models[0]
  assert.equal(muse.id, 'muse-ember-1.2-free')
  assert.equal(muse.provider, 'opencode-go')
  assert.equal(muse.api, 'openai-responses')
  assert.equal(muse.baseUrl, 'https://opencode.ai/inference/go/openai/v1')
  assert.equal(muse.contextWindow, 1_048_576)
  assert.equal(muse.maxTokens, 270_000)
  assert.deepEqual(muse.input, ['text', 'image'])
  assert.equal(muse.reasoning, true)
  assert.deepEqual(muse.thinkingLevelMap, {
    off: null, minimal: 'minimal', low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: 'max',
  })
  assert.deepEqual(muse.compat, { sessionAffinityFormat: 'openai-nosession' })
})

test('the served catalog keeps its own models after the addition', { skip: root === undefined && 'DSH_INSTALL_DIR is not set' }, async () => {
  const { resolveRouteModels } = await loadInstalledResolver()
  const { all } = await loadPiAi()
  const resolved = resolveRouteModels(request({}))
  const flash = resolved.models.find(({ id }) => id === 'deepseek-v4.1-flash')
  assert.ok(flash, 'the route still serves its installed models')
  assert.equal(flash.api, 'openai-completions', 'an addition must not repoint the route protocol')
  const builtin = all.getBuiltinModels('opencode-go').find(({ id }) => id === 'muse-ember-1.1-free')
  assert.ok(builtin, 'the installed catalog ships the former builtin gap itself')
  assert.equal(builtin.api, 'openai-responses')
})

test('a second pass skips what the catalog already describes', { skip: root === undefined && 'DSH_INSTALL_DIR is not set' }, async () => {
  const { all } = await loadPiAi()
  const installed = { providerIds: () => ['opencode-go'], models: (provider) => all.getBuiltinModels(provider) }
  const plan = planAdditions({ config: {}, installed })
  assert.deepEqual(plan.additions, [])
  assert.ok(plan.skipped.length > 0)
})

test('a user-declared model on the same multi-protocol route resolves too', { skip: root === undefined && 'DSH_INSTALL_DIR is not set' }, async () => {
  const { resolveRouteModels } = await loadInstalledResolver()
  const { all, models } = await loadPiAi()
  const installed = { providerIds: () => ['opencode-go'], models: (provider) => all.getBuiltinModels(provider) }
  const plan = planAdditions({
    config: { builtins: false, providers: { 'opencode-go': { models: { 'muse-ember-1.1': { api: 'openai-responses', baseUrl: 'https://opencode.ai/inference/go/openai/v1', name: 'Muse Ember 1.1', contextWindow: 200000, maxTokens: 64000 } } } } },
    installed,
  })
  assert.deepEqual(plan.errors, [])
  injectAdditions(models, plan)
  const resolved = resolveRouteModels(request({ models: [{ id: 'muse-ember-1.1', maxTokens: 32000 }] }))
  assert.equal(resolved.models[0].api, 'openai-responses')
  assert.equal(resolved.models[0].contextWindow, 200000)
  assert.equal(resolved.models[0].maxTokens, 32000, 'the configured entry still wins')
  assert.equal(resolved.configuredMaxTokens.get('muse-ember-1.1'), 32000)
})

test('the installed resolver reports deferred diagnostics instead of throwing', { skip: root === undefined && 'DSH_INSTALL_DIR is not set' }, async () => {
  const { resolveRouteModels } = await loadInstalledResolver()
  await loadPiAi()
  const deferred = resolveRouteModels(request({ models: [{ id: 'undescribed-model' }] }), 'deferred')
  assert.equal(deferred.models.length, 0)
  assert.match([...deferred.modelErrors.values()][0], /cannot serve model "undescribed-model"/)
})

test('an override that restates one capacity keeps the installed protocol', { skip: root === undefined && 'DSH_INSTALL_DIR is not set' }, async () => {
  const { resolveRouteModels } = await loadInstalledResolver()
  const { all, models } = await loadPiAi()
  const installed = { providerIds: () => ['opencode-go'], models: (provider) => all.getBuiltinModels(provider) }
  const plan = planAdditions({
    config: { builtins: false, override: true, providers: { 'opencode-go': { models: { 'deepseek-v4.1-flash': { maxTokens: 131072 } } } } },
    installed,
  })
  assert.deepEqual(plan.errors, [])
  injectAdditions(models, plan)
  const resolved = resolveRouteModels(request({ models: [{ id: 'deepseek-v4.1-flash' }] }))
  const flash = resolved.models[0]
  assert.equal(flash.api, 'openai-completions', 'the installed protocol survives an override that omits it')
  assert.equal(flash.baseUrl, 'https://opencode.ai/inference/go/openai/v1')
  assert.equal(flash.maxTokens, 131072)
})
