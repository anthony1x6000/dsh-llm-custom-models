/**
 * Unit tests for the catalog-supplement planner. The installed catalog is a
 * plain map here, so every rule is exercised without the pi-ai package.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { BUILTIN_MODELS, planAdditions, SERVICE } from '../lib/catalog.js'

const MUSE = {
  id: 'muse-ember-1.1-free',
  name: 'Muse Ember 1.1 Free',
  api: 'openai-responses',
  provider: 'opencode-go',
  baseUrl: 'https://opencode.ai/inference/go/openai/v1',
  input: ['text', 'image'],
  reasoning: true,
  contextWindow: 1048576,
  maxTokens: 270000,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
}

/** Installed catalog lookup over plain model arrays. */
function installedCatalog(entries) {
  const byProvider = new Map(entries.map(([provider, models]) => [provider, models]))
  return {
    providerIds: () => [...byProvider.keys()],
    models: (provider) => byProvider.get(provider) ?? [],
  }
}

/** The installed opencode-go catalog shape the planner reads: several protocols. */
function opencodeGoCatalog(extra = []) {
  return installedCatalog([
    ['opencode-go', [
      { id: 'deepseek-v4.1-flash', api: 'openai-completions', baseUrl: 'https://opencode.ai/inference/go/openai/v1' },
      { id: 'claude-haiku-5-5', api: 'anthropic-messages', baseUrl: 'https://opencode.ai/inference/go/anthropic' },
      { id: 'gpt-5.6-luna', api: 'openai-responses', baseUrl: 'https://opencode.ai/inference/go/openai/v1' },
      ...extra,
    ]],
  ])
}

test('the service name is the gate llm-pi-ai waits for', () => {
  assert.equal(SERVICE, 'customModelCatalog')
})

test('builtins describe muse-ember-1.1-free for opencode-go from pi.dev metadata', () => {
  const plan = planAdditions({ config: {}, installed: opencodeGoCatalog() })
  assert.deepEqual(plan.errors, [])
  const muse = plan.additions.find(({ provider, model }) => provider === 'opencode-go' && model.id === 'muse-ember-1.1-free')
  assert.ok(muse, 'builtin muse-ember must be planned')
  assert.equal(muse.model.api, 'openai-responses')
  assert.equal(muse.model.baseUrl, 'https://opencode.ai/inference/go/openai/v1')
  assert.equal(muse.model.contextWindow, 1048576)
  assert.equal(muse.model.maxTokens, 270000)
  assert.deepEqual(muse.model.input, ['text', 'image'])
  assert.equal(muse.model.reasoning, true)
  assert.deepEqual(muse.model.thinkingLevelMap, {
    off: null, minimal: 'minimal', low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: 'max',
  })
  assert.deepEqual(muse.model.compat, { sessionAffinityFormat: 'openai-nosession' })
  assert.equal(muse.model.provider, 'opencode-go')
})

test('builtins can be turned off', () => {
  const plan = planAdditions({ config: { builtins: false }, installed: opencodeGoCatalog() })
  assert.deepEqual(plan.additions, [])
  assert.deepEqual(plan.errors, [])
})

test('a builtin the installed catalog already lists is skipped, not duplicated', () => {
  const plan = planAdditions({ config: {}, installed: opencodeGoCatalog([MUSE]) })
  assert.equal(plan.additions.some(({ model }) => model.id === MUSE.id), false)
  assert.ok(plan.skipped.some(({ model }) => model === MUSE.id && /installed catalog/.test(reasonOf(plan))))
})

test('override replaces an installed entry instead of skipping it', () => {
  const installed = opencodeGoCatalog([{ ...MUSE, contextWindow: 1 }])
  const plan = planAdditions({
    config: { override: true, providers: { 'opencode-go': { models: { 'muse-ember-1.1-free': { contextWindow: 2 } } } } },
    installed,
  })
  const muse = plan.additions.find(({ model }) => model.id === MUSE.id)
  assert.ok(muse, 'override must produce an addition')
  assert.equal(muse.model.contextWindow, 2)
})

test('a declared model inherits the provider block defaults', () => {
  const plan = planAdditions({
    config: {
      builtins: false,
      providers: {
        'opencode-go': {
          api: 'openai-completions',
          baseUrl: 'https://example.test/go',
          contextWindow: 4096,
          maxTokens: 1024,
          input: ['text'],
          reasoning: true,
          models: { 'acme-small': { name: 'Acme Small' } },
        },
      },
    },
    installed: opencodeGoCatalog(),
  })
  assert.deepEqual(plan.errors, [])
  const acme = plan.additions[0]
  assert.equal(acme.provider, 'opencode-go')
  assert.deepEqual(acme.model, {
    id: 'acme-small',
    name: 'Acme Small',
    provider: 'opencode-go',
    api: 'openai-completions',
    baseUrl: 'https://example.test/go',
    contextWindow: 4096,
    maxTokens: 1024,
    input: ['text'],
    reasoning: true,
  })
})

test('a model entry overrides fields the provider block set', () => {
  const plan = planAdditions({
    config: {
      builtins: false,
      providers: {
        'opencode-go': {
          api: 'openai-completions',
          baseUrl: 'https://example.test/go',
          models: { 'acme-small': { api: 'anthropic-messages', baseUrl: 'https://example.test/anthropic', maxTokens: 2048 } },
        },
      },
    },
    installed: opencodeGoCatalog(),
  })
  assert.deepEqual(plan.errors, [])
  assert.equal(plan.additions[0].model.api, 'anthropic-messages')
  assert.equal(plan.additions[0].model.baseUrl, 'https://example.test/anthropic')
  assert.equal(plan.additions[0].model.maxTokens, 2048)
})

test('the provider catalog supplies the api and endpoint when one protocol is unambiguous', () => {
  const installed = installedCatalog([
    ['deepseek', [
      { id: 'deepseek-chat', api: 'openai-completions', baseUrl: 'https://api.deepseek.com/v1' },
      { id: 'deepseek-reasoner', api: 'openai-completions', baseUrl: 'https://api.deepseek.com/v1' },
    ]],
  ])
  const plan = planAdditions({
    config: { builtins: false, providers: { deepseek: { models: { 'deepseek-next': {} } } } },
    installed,
  })
  assert.deepEqual(plan.errors, [])
  assert.equal(plan.additions[0].model.api, 'openai-completions')
  assert.equal(plan.additions[0].model.baseUrl, 'https://api.deepseek.com/v1')
})

test('an ambiguous provider without a configured api reports that the model needs one', () => {
  const plan = planAdditions({
    config: { builtins: false, providers: { 'opencode-go': { models: { 'mystery-free': {} } } } },
    installed: opencodeGoCatalog(),
  })
  assert.equal(plan.additions.length, 0)
  assert.equal(plan.errors.length, 1)
  assert.match(plan.errors[0].message, /"mystery-free"/)
  assert.match(plan.errors[0].message, /api/)
  assert.match(plan.errors[0].message, /providers\.opencode-go\.api/)
})

test('an ambiguous endpoint for the chosen protocol needs a baseUrl', () => {
  const installed = installedCatalog([
    ['acme', [
      { id: 'acme-a', api: 'openai-completions', baseUrl: 'https://a.test/v1' },
      { id: 'acme-b', api: 'openai-completions', baseUrl: 'https://b.test/v1' },
    ]],
  ])
  const plan = planAdditions({
    config: { builtins: false, providers: { acme: { api: 'openai-completions', models: { 'acme-c': {} } } } },
    installed,
  })
  assert.equal(plan.additions.length, 0)
  assert.match(plan.errors[0].message, /baseUrl/)
})

test('a provider the installed catalog does not ship is refused with the route fix', () => {
  const plan = planAdditions({
    config: { builtins: false, providers: { 'acme-gateway': { api: 'openai-completions', baseUrl: 'https://acme.test/v1', models: { big: {} } } } },
    installed: opencodeGoCatalog(),
  })
  assert.equal(plan.additions.length, 0)
  assert.match(plan.errors[0].message, /not in the installed pi-ai catalog/)
  assert.match(plan.errors[0].message, /llm-pi-ai.*providers/)
})

test('capacities must be positive integers when declared', () => {
  const plan = planAdditions({
    config: {
      builtins: false,
      providers: { 'opencode-go': { api: 'openai-completions', models: { bad: { contextWindow: 0, maxTokens: -4 } } } },
    },
    installed: opencodeGoCatalog(),
  })
  assert.equal(plan.additions.length, 0)
  assert.equal(plan.errors.length, 2)
  assert.match(plan.errors.map(({ message }) => message).join('\n'), /contextWindow/)
  assert.match(plan.errors.map(({ message }) => message).join('\n'), /maxTokens/)
})

test('an empty model id and an unknown input modality are refused', () => {
  const plan = planAdditions({
    config: {
      builtins: false,
      providers: {
        'opencode-go': {
          api: 'openai-completions',
          models: { '': {}, 'with-video': { input: ['video'] } },
        },
      },
    },
    installed: opencodeGoCatalog(),
  })
  assert.equal(plan.additions.length, 0)
  const text = plan.errors.map(({ message }) => message).join('\n')
  assert.match(text, /non-empty model id/)
  assert.match(text, /input/)
})

test('user configuration beats a builtin of the same id', () => {
  const plan = planAdditions({
    config: { providers: { 'opencode-go': { models: { 'muse-ember-1.1-free': { contextWindow: 8192 } } } } },
    installed: opencodeGoCatalog(),
  })
  assert.deepEqual(plan.errors, [])
  const matches = plan.additions.filter(({ model }) => model.id === 'muse-ember-1.1-free')
  assert.equal(matches.length, 1, 'one addition per provider/model')
  assert.equal(matches[0].model.contextWindow, 8192)
})

test('a raw reasoning flag and thinking map pass through untouched', () => {
  const levelMap = { off: null, low: 'low', high: 'high' }
  const plan = planAdditions({
    config: {
      builtins: false,
      providers: { 'opencode-go': { api: 'openai-responses', baseUrl: 'https://x.test', models: { thinker: { reasoning: true, thinkingLevelMap: levelMap } } } },
    },
    installed: opencodeGoCatalog(),
  })
  assert.deepEqual(plan.errors, [])
  assert.deepEqual(plan.additions[0].model.thinkingLevelMap, levelMap)
})

test('an unknown top-level key is reported instead of ignored', () => {
  const plan = planAdditions({ config: { builtins: false, builtin: true }, installed: opencodeGoCatalog() })
  assert.equal(plan.additions.length, 0)
  assert.match(plan.errors[0].message, /builtins/)
})

/** Concatenated skip reasons, for readable assertions. */
function reasonOf(plan) {
  return plan.skipped.map(({ reason }) => reason).join('\n')
}

test('builtins describe every known listing as a full pi-ai model', () => {
  for (const { provider, model } of BUILTIN_MODELS) {
    assert.equal(typeof provider, 'string')
    assert.equal(typeof model.id, 'string')
    assert.equal(model.provider, provider)
    assert.equal(typeof model.api, 'string')
    assert.equal(typeof model.baseUrl, 'string')
    assert.ok(model.contextWindow > 0)
    assert.ok(model.maxTokens > 0)
    assert.ok(Array.isArray(model.input) && model.input.length > 0)
    assert.equal(typeof model.reasoning, 'boolean')
  }
})

test('override keeps the installed entry fields it does not restate', () => {
  // The tempting way to correct one field is to write only that field; the
  // protocol and endpoint must then come from the entry the catalog already has.
  const installed = installedCatalog([['opencode-go', [{
    id: 'deepseek-v4.1-flash',
    name: 'DeepSeek V4.1 Flash',
    api: 'openai-completions',
    baseUrl: 'https://opencode.ai/inference/go/openai/v1',
    contextWindow: 1048576,
    maxTokens: 64000,
    input: ['text'],
    reasoning: true,
  }]]])
  const plan = planAdditions({
    config: { builtins: false, override: true, providers: { 'opencode-go': { models: { 'deepseek-v4.1-flash': { maxTokens: 131072 } } } } },
    installed,
  })
  assert.deepEqual(plan.errors, [])
  const flash = plan.additions[0].model
  assert.equal(flash.api, 'openai-completions', 'the installed protocol is inherited')
  assert.equal(flash.baseUrl, 'https://opencode.ai/inference/go/openai/v1')
  assert.equal(flash.contextWindow, 1048576)
  assert.equal(flash.maxTokens, 131072, 'the configured field still wins')
  assert.equal(flash.name, 'DeepSeek V4.1 Flash')
  assert.deepEqual(flash.input, ['text'])
})

test('planner messages leave the package prefix to the logger', () => {
  const plan = planAdditions({ config: { nope: true }, installed: opencodeGoCatalog() })
  assert.equal(plan.errors[0].message, 'unknown option "nope"; expected builtins, override, providers')
})
