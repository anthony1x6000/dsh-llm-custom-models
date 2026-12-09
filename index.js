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

import { injectAdditions, planAdditions, SERVICE } from './lib/catalog.js'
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
    // The same object `llm-pi-ai` reads: writing here changes what routes serve.
    const modelsOf = (provider) => Object.values(catalog.models[provider] ?? {})
    const installed = {
      // Chat catalog routes only: a provider the catalog ships for images alone
      // cannot serve a chat request, so describing chat models on it would mislead.
      providerIds: () => Object.keys(catalog.models).filter((provider) => modelsOf(provider).length > 0),
      models: modelsOf,
    }
    const plan = planAdditions({ config, installed })
    report.errors.push(...plan.errors)
    report.skipped.push(...plan.skipped)
    for (const { message } of plan.errors) logger?.warn?.(`llm-custom-models: ${message}`)
    for (const { provider, model, reason } of plan.skipped) {
      logger?.debug?.(`llm-custom-models: skipped ${provider}/${model}: ${reason}`)
    }
    const written = injectAdditions(catalog.models, plan)
    report.additions.push(...plan.additions)
    if (written > 0) {
      logger?.info?.(
        `llm-custom-models: described ${written} model(s) the installed pi-ai catalog does not ship`
        + ` (${plan.additions.map(({ provider, model }) => `${provider}/${model.id}`).join(', ')})`,
      )
    } else if (plan.skipped.length > 0) {
      // Silence here would read as success for config that changes nothing.
      logger?.info?.(
        `llm-custom-models: nothing to describe; ${plan.skipped.length} model(s) are already in the installed catalog`,
      )
    }
    logger?.debug?.(`llm-custom-models: catalog read from ${catalog.source}`)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    report.errors.push({ message })
    logger?.error?.(`llm-custom-models: ${message}`)
  }
}
