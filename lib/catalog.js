/**
 * Planning and injection of "catalog supplements": model descriptors that the
 * installed pi-ai catalog does not ship but an installed route can serve.
 *
 * `llm-pi-ai` resolves each configured model's wire protocol, endpoint, and
 * capacities from the installed catalog, so a model newer than the installed
 * pi-ai release is refused with "needs an api" even though the provider serves
 * it. Describing such a model here puts it in the installed catalog itself:
 * every consumer of that catalog — route resolution, the model picker, model
 * discovery — then sees a model the installed release simply predates.
 *
 * The module is dependency-free and pure enough to unit test: callers pass the
 * installed catalog lookup, and injection targets the live `MODELS` object.
 *
 * @module dsh-llm-custom-models/catalog
 */

/** Service the bundle's patch makes `llm-pi-ai` require before it activates. */
export const SERVICE = 'customModelCatalog'

/** Request modalities a model may accept, matching pi-ai's `Model.input`. */
export const MODALITIES = ['text', 'image']

/** pi-ai thinking levels a descriptor may map, in escalation order. */
export const THINKING_LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']

/**
 * Models upstream pi-ai publishes but the installed catalog release predates.
 *
 * Each entry is the descriptor pi.dev publishes for the provider, including the
 * endpoint and compatibility flags that differ from the provider's other
 * models. An id the installed catalog already serves is skipped, so these stay
 * inert once a pi-ai upgrade ships them.
 */
export const BUILTIN_MODELS = [
  {
    provider: 'opencode-go',
    model: {
      id: 'muse-ember-1.1-free',
      name: 'Muse Ember 1.1 Free',
      provider: 'opencode-go',
      api: 'openai-responses',
      baseUrl: 'https://opencode.ai/inference/go/openai/v1',
      input: ['text', 'image'],
      reasoning: true,
      thinkingLevelMap: { off: null, minimal: 'minimal', low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: 'max' },
      contextWindow: 1_048_576,
      maxTokens: 270_000,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      compat: { sessionAffinityFormat: 'openai-nosession' },
    },
  },
  {
    provider: 'opencode',
    model: {
      id: 'muse-ember-1.1-free',
      name: 'Muse Ember 1.1 Free',
      provider: 'opencode',
      api: 'openai-responses',
      baseUrl: 'https://opencode.ai/inference/openai/v1',
      input: ['text', 'image'],
      reasoning: true,
      thinkingLevelMap: { off: null, minimal: 'minimal', low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: 'max' },
      contextWindow: 1_048_576,
      maxTokens: 270_000,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      compat: { sessionAffinityFormat: 'openai-nosession' },
    },
  },
]

/** Option keys a `providers` block accepts. */
const PROVIDER_KEYS = new Set([
  'api', 'baseUrl', 'contextWindow', 'maxTokens', 'input', 'reasoning',
  'thinkingLevelMap', 'cost', 'compat', 'headers', 'inputLimits', 'models',
])

/** Option keys one model entry accepts (the provider block minus `models`, plus its display name). */
const MODEL_KEYS = new Set([...[...PROVIDER_KEYS].filter((key) => key !== 'models'), 'name'])

/** Keys merged field-by-field across provider, builtin, and entry layers. */
const MERGED_KEYS = ['compat', 'headers', 'thinkingLevelMap', 'cost', 'inputLimits']

/** True for a plain object (not an array or null). */
function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** `provider\0model`, the identity a supplement is deduplicated by. */
function keyOf(provider, id) {
  return `${provider}\0${id}`
}

/** Report an error without throwing, so one bad entry cannot hide the rest. */
function fail(plan, message, provider, model) {
  plan.errors.push({
    ...provider === undefined ? {} : { provider },
    ...model === undefined ? {} : { model },
    message,
  })
}

/**
 * Read one model reference from a raw descriptor. Values are validated here so
 * a structural mistake is reported once, against the entry that made it,
 * instead of surfacing later as a resolver diagnostic about another layer.
 * @param provider - route key, for diagnostics.
 * @param id - model id, for diagnostics.
 * @param value - raw descriptor.
 * @param plan - collector for errors.
 * @param keys - option keys this layer accepts.
 * @returns the validated descriptor, or undefined when it cannot be used.
 */
function readDescriptor(provider, id, value, plan, keys) {
  if (!isPlainObject(value)) {
    fail(plan, `"${id}" in provider "${provider}" must be a mapping of model options`, provider, id)
    return undefined
  }
  let usable = true
  for (const option of Object.keys(value)) {
    if (!keys.has(option)) {
      fail(plan, `model "${id}" on provider "${provider}" sets unknown option "${option}"; expected one of ${[...keys].join(', ')}`, provider, id)
      usable = false
    }
  }
  const descriptor = {}
  const { name, api, baseUrl, contextWindow, maxTokens, input, reasoning, thinkingLevelMap } = value
  if (name !== undefined) {
    if (typeof name !== 'string' || name.length === 0) {
      fail(plan, `model "${id}" on provider "${provider}" name must be a non-empty string`, provider, id)
      usable = false
    } else descriptor.name = name
  }
  if (api !== undefined) {
    if (typeof api !== 'string' || api.length === 0) {
      fail(plan, `model "${id}" on provider "${provider}" api must be a non-empty string`, provider, id)
      usable = false
    } else descriptor.api = api
  }
  if (baseUrl !== undefined) {
    if (typeof baseUrl !== 'string' || !/^https?:\/\/\S+$/.test(baseUrl)) {
      fail(plan, `model "${id}" on provider "${provider}" baseUrl must be an absolute http(s) URL`, provider, id)
      usable = false
    } else descriptor.baseUrl = baseUrl
  }
  for (const [field, capacity] of [['contextWindow', contextWindow], ['maxTokens', maxTokens]]) {
    if (capacity === undefined) continue
    if (!Number.isSafeInteger(capacity) || capacity <= 0) {
      fail(plan, `model "${id}" on provider "${provider}" ${field} must be a positive integer`, provider, id)
      usable = false
    } else descriptor[field] = capacity
  }
  if (input !== undefined) {
    const declared = Array.isArray(input) ? input : []
    const invalid = !Array.isArray(input) || declared.some((modality) => !MODALITIES.includes(modality))
    if (invalid) {
      fail(plan, `model "${id}" on provider "${provider}" input must be a subset of ${MODALITIES.join(', ')}`, provider, id)
      usable = false
    } else if (declared.length > 0) descriptor.input = [...new Set(declared)]
  }
  if (reasoning !== undefined) {
    if (typeof reasoning !== 'boolean') {
      fail(plan, `model "${id}" on provider "${provider}" reasoning must be true or false`, provider, id)
      usable = false
    } else descriptor.reasoning = reasoning
  }
  if (thinkingLevelMap !== undefined) {
    const map = readThinkingLevelMap(provider, id, thinkingLevelMap, plan)
    if (map === undefined) usable = false
    else descriptor.thinkingLevelMap = map
  }
  for (const field of ['compat', 'headers', 'cost', 'inputLimits']) {
    if (value[field] === undefined) continue
    if (!isPlainObject(value[field])) {
      fail(plan, `model "${id}" on provider "${provider}" ${field} must be a mapping`, provider, id)
      usable = false
    } else descriptor[field] = structuredClone(value[field])
  }
  if (reasoning !== undefined && reasoning === false && thinkingLevelMap !== undefined) {
    fail(plan, `model "${id}" on provider "${provider}" declares reasoning levels on a non-reasoning model`, provider, id)
    usable = false
  }
  return usable ? descriptor : undefined
}

/**
 * Validate one thinking-level map: every key a pi-ai level, every value the
 * wire spelling or `null` for "unsupported".
 */
function readThinkingLevelMap(provider, id, value, plan) {
  if (!isPlainObject(value)) {
    fail(plan, `model "${id}" on provider "${provider}" thinkingLevelMap must be a mapping`, provider, id)
    return undefined
  }
  const map = {}
  for (const [level, wire] of Object.entries(value)) {
    if (!THINKING_LEVELS.includes(level)) {
      fail(plan, `model "${id}" on provider "${provider}" thinkingLevelMap names "${level}"; levels are ${THINKING_LEVELS.join(', ')}`, provider, id)
      return undefined
    }
    if (wire !== null && (typeof wire !== 'string' || wire.length === 0)) {
      fail(plan, `model "${id}" on provider "${provider}" thinkingLevelMap.${level} must be a non-empty wire value or null`, provider, id)
      return undefined
    }
    map[level] = wire
  }
  return map
}

/**
 * Read one `providers` value: shared defaults that every model entry on the
 * route inherits, plus the entries themselves.
 */
function readProviderBlock(provider, value, plan) {
  const block = readDescriptor(provider, `<${provider}>`, value, plan, PROVIDER_KEYS)
  if (block === undefined) return undefined
  const models = value.models === undefined ? {} : value.models
  if (!isPlainObject(models)) {
    fail(plan, `provider "${provider}" models must be a mapping of model ids to model options`, provider)
    return undefined
  }
  return { defaults: block, models }
}

/** Pick a single field through the layer precedence: entry, builtin, provider. */
function pick(layers, field) {
  for (const layer of layers) {
    if (layer !== undefined && layer[field] !== undefined) return layer[field]
  }
  return undefined
}

/** Merge a map-valued field across layers, least specific first. */
function mergeMap(layers, field) {
  const merged = {}
  let any = false
  for (const layer of [...layers].reverse()) {
    if (layer?.[field] === undefined) continue
    Object.assign(merged, layer[field])
    any = true
  }
  return any ? merged : undefined
}

/** The wire protocols the installed catalog uses on one route, most common first. */
function catalogApis(models) {
  const counts = new Map()
  for (const model of models) counts.set(model.api, (counts.get(model.api) ?? 0) + 1)
  return [...counts.entries()].sort((left, right) => right[1] - left[1]).map(([api]) => api)
}

/** The endpoint every installed model speaking `api` shares, or undefined. */
function catalogBaseUrl(models, api) {
  const urls = new Set(models.filter((model) => model.api === api).map((model) => model.baseUrl))
  return urls.size === 1 ? [...urls][0] : undefined
}

/**
 * Describe one route model by filling every unset field from the more specific
 * layers below it, then from the installed catalog when that leaves exactly one
 * answer. Anything still ambiguous is a configuration error naming the field,
 * because a guess here becomes a wrong request later.
 */
function describeModel(provider, id, layers, installedModels, plan) {
  const [entry, builtin, defaults] = layers
  // An override replaces one field of a model the catalog already describes; the
  // rest of that entry (protocol, endpoint, capacities) is still the truth.
  const installedEntry = installedModels.find((model) => model.id === id)
  const chain = installedEntry === undefined ? layers : [...layers, installedEntry]
  const api = pick(chain, 'api') ?? (() => {
    const offered = catalogApis(installedModels)
    return offered.length === 1 ? offered[0] : undefined
  })()
  if (api === undefined) {
    fail(plan,
      `model "${id}" on provider "${provider}" needs an api; set providers.${provider}.api (or`
      + ` providers.${provider}.models.${id}.api) to the wire protocol its endpoint speaks`
      + ` (${[...new Set(installedModels.map((model) => model.api))].join(', ') || 'openai-completions, openai-responses, anthropic-messages, google-generative-ai'})`,
      provider, id)
    return undefined
  }
  const baseUrl = pick(chain, 'baseUrl') ?? catalogBaseUrl(installedModels, api)
  if (baseUrl === undefined) {
    fail(plan,
      `model "${id}" on provider "${provider}" needs a baseUrl; the installed models speaking "${api}"`
      + ` disagree, so set providers.${provider}.baseUrl (or providers.${provider}.models.${id}.baseUrl)`,
      provider, id)
    return undefined
  }
  const model = {
    id,
    name: pick(chain, 'name') ?? builtin?.name ?? id,
    provider,
    api,
    baseUrl,
  }
  for (const field of ['contextWindow', 'maxTokens']) {
    const value = pick(chain, field)
    if (value !== undefined) model[field] = value
  }
  const input = pick(chain, 'input')
  if (input !== undefined) model.input = [...input]
  const reasoning = pick(chain, 'reasoning')
  if (reasoning !== undefined) model.reasoning = reasoning
  for (const field of MERGED_KEYS) {
    const value = mergeMap(chain, field)
    if (value !== undefined) model[field] = value
  }
  return model
}

/**
 * Plan every catalog addition this configuration asks for.
 *
 * Precedence per field: the model entry, then the builtin descriptor for that
 * id, then the provider block, then—for `override`—the catalog entry being
 * replaced, whose protocol and endpoint it usually means to keep. Fields the
 * installed catalog leaves ambiguous fall back to the route's single protocol.
 * Errors are collected, never thrown, so one unusable entry cannot stop the
 * others or the Harness.
 *
 * @param input - planning inputs.
 * @param input.config - the plugin's raw `config` value.
 * @param input.installed - installed catalog lookup: `providerIds()` and `models(provider)`.
 * @param input.builtins - builtin supplements; defaults to {@link BUILTIN_MODELS}.
 * @returns additions to inject, plus errors and skips for logging.
 */
export function planAdditions({ config, installed, builtins = BUILTIN_MODELS }) {
  const plan = { additions: [], errors: [], skipped: [] }
  const raw = config === undefined || config === null ? {} : config
  if (!isPlainObject(raw)) {
    fail(plan, 'config must be a mapping')
    return plan
  }
  for (const option of Object.keys(raw)) {
    if (option === 'builtins' || option === 'override' || option === 'providers') continue
    fail(plan, `unknown option "${option}"; expected builtins, override, providers`)
  }
  if (raw.builtins !== undefined && typeof raw.builtins !== 'boolean') {
    fail(plan, 'builtins must be true or false')
  }
  if (raw.override !== undefined && typeof raw.override !== 'boolean') {
    fail(plan, 'override must be true or false')
  }
  const knownProviders = new Set(installed.providerIds())
  const providers = raw.providers === undefined ? {} : raw.providers
  if (!isPlainObject(providers)) {
    fail(plan, 'providers must be a mapping of provider routes')
    return plan
  }

  // Builtins first: a user entry for the same id layers on top of them instead
  // of replacing the endpoint and protocol metadata it did not restate.
  const builtinByKey = new Map()
  if (raw.builtins !== false) {
    for (const { provider, model } of builtins) {
      if (typeof provider !== 'string' || provider.length === 0) continue
      // A builtin for a route this pi-ai release does not ship has nowhere to
      // go; it is not a configuration mistake, so it stays quiet.
      if (!knownProviders.has(provider)) continue
      builtinByKey.set(keyOf(provider, model.id), model)
    }
  }
  const candidates = new Map()
  for (const [key, model] of builtinByKey) {
    candidates.set(key, { provider: key.split('\0')[0], id: model.id, builtin: model })
  }
  for (const [provider, blockValue] of Object.entries(providers)) {
    if (provider.length === 0) {
      fail(plan, 'a providers entry has an empty provider route id')
      continue
    }
    const block = readProviderBlock(provider, blockValue, plan)
    if (block === undefined) continue
    for (const [id, entryValue] of Object.entries(block.models)) {
      if (id.length === 0) {
        fail(plan, `provider "${provider}" declares an empty model id; model entries need a non-empty model id`, provider)
        continue
      }
      const entry = readDescriptor(provider, id, entryValue ?? {}, plan, MODEL_KEYS)
      if (entry === undefined) continue
      const key = keyOf(provider, id)
      candidates.set(key, { provider, id, entry, defaults: block.defaults, builtin: builtinByKey.get(key) })
    }
  }

  const override = raw.override === true
  const seen = new Set()
  for (const [key, candidate] of candidates) {
    const { provider, id } = candidate
    if (seen.has(key)) {
      fail(plan, `model "${id}" on provider "${provider}" is declared more than once`, provider, id)
      continue
    }
    seen.add(key)
    if (!knownProviders.has(provider)) {
      fail(plan,
        `provider "${provider}" is not in the installed pi-ai catalog, so a supplement cannot describe`
        + ' models on it; declare the route in llm-pi-ai\'s providers config with its api, baseURL, and models',
        provider, id)
      continue
    }
    const installedModels = installed.models(provider)
    if (installedModels.some((model) => model.id === id) && !override) {
      plan.skipped.push({ provider, model: id, reason: `"${id}" is already in the installed catalog` })
      continue
    }
    const model = describeModel(provider, id, [candidate.entry, candidate.builtin, candidate.defaults], installedModels, plan)
    if (model !== undefined) plan.additions.push({ provider, model })
  }
  return plan
}

/**
 * Write the plan's additions into pi-ai's current catalog object.
 * @param models - pi-ai's `MODELS` object (mutable, keyed provider → model id → model).
 * @param plan - the plan from {@link planAdditions}.
 * @returns how many entries were written.
 */
export function injectAdditions(models, plan) {
  let written = 0
  for (const { provider, model } of plan.additions) {
    models[provider] ??= {}
    models[provider][model.id] = model
    written += 1
  }
  return written
}
