/**
 * Host half of the custom-model-catalog bundle.
 *
 * pi-ai ships the model catalog, and `llm-pi-ai` resolves each route model's
 * wire protocol, endpoint, and capacities from it. A model newer than the
 * installed pi-ai release therefore fails route resolution with
 * `provider "…" model "…" needs an api` even though the provider serves it, and
 * a route that serves several protocols (opencode-go) cannot fix that with one
 * route-level `api` without repointing the models it already serves.
 *
 * This plugin describes the missing models in the installed catalog itself, so
 * the same resolver — and the model picker and discovery — sees them. Nothing
 * is proxied: requests still go through `llm-pi-ai`'s own pi-ai provider.
 *
 * The bundle patch makes `llm-pi-ai` require the `customModelCatalog` service,
 * which this plugin provides. Its route resolution therefore always runs after
 * the catalog is described, whatever order the loader mounts rows in. The
 * service is provided before the first await and kept even when configuration
 * is unusable, so a mistake here downgrades to "no supplements" instead of
 * leaving the Harness without any model route.
 *
 * @module dsh-llm-custom-models
 */

import { injectAdditions, isVisible, planAdditions, SERVICE } from './lib/catalog.js'
import { loadCatalog } from './lib/runtime.js'

export const name = 'llm-custom-models'

/**
 * Describe missing models, then provide the service `llm-pi-ai` waits for.
 *
 * Never throws: a failure is reported through the logger and through the
 * service value, which exposes what was added and why anything was refused.
 *
 * @param ctx - Host plugin context.
 * @param config - this row's config: `builtins`, `override`, and `providers`.
 */
export async function apply(ctx, config = {}) {
  /** What this activation described; other plugins may read it through the service. */
  const report = { additions: [], errors: [], skipped: [], source: undefined }
  // Provided before the first await: dependents activate only once this fiber
  // is active, so a slow catalog load still gates them; a rejected row does
  // not, because a row without a Config schema cannot be rejected.
  ctx.provide(SERVICE, report)
  const logger = ctx.logger

  try {
    const catalog = await loadCatalog()
    report.source = catalog.source
    const installed = {
      // Chat catalog routes only: a provider listed for images alone cannot
      // serve a chat request, so describing chat models on it would mislead.
      providerIds: () => Object.keys(catalog.models).filter((provider) => catalog.providers.getBuiltinModels(provider).length > 0),
      models: (provider) => catalog.providers.getBuiltinModels(provider),
    }
    const plan = planAdditions({ config, installed })
    report.errors.push(...plan.errors)
    report.skipped.push(...plan.skipped)
    for (const { message } of plan.errors) logger?.warn?.(`llm-custom-models: ${message}`)
    const written = injectAdditions(catalog.models, plan)
    report.additions.push(...plan.additions)
    if (written > 0) {
      logger?.info?.(
        `llm-custom-models: described ${written} model(s) the installed pi-ai catalog does not ship`
        + ` (${plan.additions.map(({ provider, model }) => `${provider}/${model.id}`).join(', ')})`,
      )
    }
    // Two pi-ai copies would make the mutation invisible to llm-pi-ai; say so
    // instead of leaving a model that looks configured but is never served.
    for (const { provider, model } of plan.additions) {
      if (isVisible(catalog.providers, provider, model.id)) continue
      const message = `model "${model.id}" on provider "${provider}" landed in a different pi-ai copy than`
        + ' llm-pi-ai reads; install this bundle where llm-pi-ai resolves its dependencies'
      report.errors.push({ provider, model: model.id, message })
      logger?.error?.(`llm-custom-models: ${message}`)
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    report.errors.push({ message })
    logger?.error?.(`llm-custom-models: ${message}`)
  }
}
