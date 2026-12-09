/**
 * Unit tests for catalog discovery seams: URL derivation with and without a
 * working resolver, and the load failure that must not look like success.
 */
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { test } from 'node:test'

import { generatedCatalogCandidates, loadCatalog, PI_AI_PROVIDERS } from '../lib/runtime.js'

const scratch = join(import.meta.dirname, '..', '.tmp', 'runtime-fixture')
mkdirSync(join(scratch, 'dist', 'providers'), { recursive: true })
writeFileSync(join(scratch, 'dist', 'providers', 'all.js'), 'export const getBuiltinModels = () => []\n')
const catalogPath = join(scratch, 'dist', 'models.generated.js')
writeFileSync(catalogPath, 'export const MODELS = {}\n')

test('the catalog URL derives from the resolved provider module', () => {
  const allUrl = pathToFileURL(join(scratch, 'dist', 'providers', 'all.js')).href
  const candidates = generatedCatalogCandidates({
    resolve: (specifier) => {
      assert.equal(specifier, PI_AI_PROVIDERS)
      return allUrl
    },
    installDir: undefined,
    moduleUrl: undefined,
  })
  assert.equal(candidates.length, 1)
  assert.equal(candidates[0], pathToFileURL(catalogPath).href)
})

test('a restricted resolver falls back to the installation directory', () => {
  // `<node_modules>/@deepseek-ai/dsh` is `DSH_INSTALL_DIR`; pi-ai is its sibling.
  const modules = join(scratch, 'install', 'node_modules')
  mkdirSync(join(modules, '@deepseek-ai', 'dsh'), { recursive: true })
  mkdirSync(join(modules, '@earendil-works', 'pi-ai', 'dist'), { recursive: true })
  const installed = join(modules, '@earendil-works', 'pi-ai', 'dist', 'models.generated.js')
  writeFileSync(installed, 'export const MODELS = {}\n')
  const candidates = generatedCatalogCandidates({
    resolve: () => { throw new Error('import.meta.resolve is not available') },
    installDir: join(modules, '@deepseek-ai', 'dsh'),
    moduleUrl: undefined,
  })
  assert.deepEqual(candidates, [pathToFileURL(installed).href])
})

test('a missing catalog is reported, never mistaken for an empty one', async () => {
  await assert.rejects(
    () => loadCatalog({
      load: async (specifier) => {
        if (specifier === PI_AI_PROVIDERS) return { getBuiltinModels: () => [] }
        throw new Error('missing')
      },
      resolve: () => pathToFileURL(join(scratch, 'dist', 'providers', 'all.js')).href,
      installDir: undefined,
      moduleUrl: undefined,
    }),
    /could not load pi-ai's generated catalog/,
  )
})

test('loading returns the mutable catalog beside the provider table', async () => {
  const MODELS = { acme: { 'acme-large': { id: 'acme-large' } } }
  const providers = { getBuiltinModels: (provider) => Object.values(MODELS[provider] ?? {}) }
  const catalog = await loadCatalog({
    load: async (specifier) => specifier === PI_AI_PROVIDERS ? providers : { MODELS },
    resolve: () => pathToFileURL(join(scratch, 'dist', 'providers', 'all.js')).href,
    installDir: undefined,
    moduleUrl: undefined,
  })
  assert.equal(catalog.models, MODELS)
  assert.equal(catalog.providers, providers)
  assert.equal(catalog.source, pathToFileURL(catalogPath).href)
})
