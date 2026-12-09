/**
 * Unit tests for catalog discovery seams: URL derivation from a resolver, an
 * installation directory, and an ancestor walk, plus the load failure that must
 * not look like success.
 *
 * A plugin installed from a local checkout is a symlink into a tree that has no
 * `node_modules` of its own, and the Harness's resolver only routes a bare
 * specifier to the installation for a linked tree that declares it as a peer
 * dependency. Discovery therefore must not depend on a bare `@earendil-works/pi-ai`
 * import: these tests pin the file-URL paths that work for both install kinds.
 */
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { test } from 'node:test'

import { generatedCatalogCandidates, loadCatalog, PI_AI_PROVIDERS } from '../lib/runtime.js'

const scratch = join(import.meta.dirname, '..', '.tmp', 'runtime-fixture')
mkdirSync(join(scratch, 'dist', 'providers'), { recursive: true })
const allPath = join(scratch, 'dist', 'providers', 'all.js')
writeFileSync(allPath, 'export const getBuiltinModels = () => []\n')
const catalogPath = join(scratch, 'dist', 'models.generated.js')
writeFileSync(catalogPath, 'export const MODELS = {}\n')
const catalogUrl = pathToFileURL(catalogPath).href

/** A fake installation: `<modules>/@deepseek-ai/dsh` with pi-ai beside it. */
function fakeInstallation(name) {
  const modules = join(scratch, name, 'node_modules')
  mkdirSync(join(modules, '@deepseek-ai', 'dsh'), { recursive: true })
  mkdirSync(join(modules, '@earendil-works', 'pi-ai', 'dist'), { recursive: true })
  const installed = join(modules, '@earendil-works', 'pi-ai', 'dist', 'models.generated.js')
  writeFileSync(installed, 'export const MODELS = {}\n')
  return { modules, installDir: join(modules, '@deepseek-ai', 'dsh'), url: pathToFileURL(installed).href }
}

test('the catalog URL derives from the resolved provider module', () => {
  const candidates = generatedCatalogCandidates({
    resolve: (specifier) => {
      assert.equal(specifier, PI_AI_PROVIDERS)
      return pathToFileURL(allPath).href
    },
    installDir: undefined,
    moduleUrl: undefined,
  })
  assert.deepEqual(candidates, [catalogUrl])
})

test('a resolver that cannot see pi-ai falls back to the installation directory', () => {
  const installation = fakeInstallation('install')
  const candidates = generatedCatalogCandidates({
    resolve: () => { throw new Error('a linked checkout has no bare pi-ai specifier') },
    installDir: installation.installDir,
    moduleUrl: undefined,
  })
  assert.deepEqual(candidates, [installation.url])
})

test('a linked checkout finds the installation catalog, not one under the checkout', () => {
  const installation = fakeInstallation('linked')
  // The linked tree has no node_modules: an ancestor walk from it finds nothing.
  const moduleUrl = pathToFileURL(join(scratch, 'checkout', 'lib', 'runtime.js')).href
  const candidates = generatedCatalogCandidates({
    resolve: () => { throw new Error('bare specifiers are not routed for a linked tree') },
    installDir: installation.installDir,
    moduleUrl,
  })
  assert.deepEqual(candidates, [installation.url])
})

test('the copy llm-pi-ai resolves wins over a different one at the top level', () => {
  // llm-pi-ai resolves pi-ai from its own directory. When its dependency is
  // nested there, a top-level pi-ai can be a second, different version; writing
  // into that one would describe a catalog nothing reads.
  const modules = join(scratch, 'nested', 'node_modules')
  const nested = join(modules, '@deepseek-ai', 'dsh-llm-pi-ai', 'node_modules', '@earendil-works', 'pi-ai', 'dist', 'models.generated.js')
  const topLevel = join(modules, '@earendil-works', 'pi-ai', 'dist', 'models.generated.js')
  for (const file of [nested, topLevel]) {
    mkdirSync(join(file, '..'), { recursive: true })
    writeFileSync(file, 'export const MODELS = {}\n')
  }
  const installDir = join(modules, '@deepseek-ai', 'dsh')
  mkdirSync(installDir, { recursive: true })
  const candidates = generatedCatalogCandidates({
    // A resolver that would hand back the top-level copy, as a profile-scoped
    // resolver does when two versions exist.
    resolve: () => pathToFileURL(topLevel).href,
    installDir,
    moduleUrl: undefined,
  })
  assert.equal(candidates[0], pathToFileURL(nested).href, 'the consumer\'s own copy is authoritative')
  assert.ok(candidates.includes(pathToFileURL(topLevel).href), 'the top-level copy stays a fallback')
})

test('a copied profile install is found by walking up from the module', () => {
  const modules = join(scratch, 'profile', 'node_modules')
  const installed = join(modules, '@earendil-works', 'pi-ai', 'dist', 'models.generated.js')
  mkdirSync(join(modules, '@earendil-works', 'pi-ai', 'dist'), { recursive: true })
  writeFileSync(installed, 'export const MODELS = {}\n')
  const moduleUrl = pathToFileURL(join(modules, 'dsh-llm-custom-models', 'lib', 'runtime.js')).href
  const candidates = generatedCatalogCandidates({ resolve: undefined, installDir: undefined, moduleUrl })
  assert.deepEqual(candidates, [pathToFileURL(installed).href])
})

test('a missing catalog is reported, never mistaken for an empty one', async () => {
  await assert.rejects(
    () => loadCatalog({
      load: async () => { throw new Error('missing') },
      resolve: () => { throw new Error('unresolvable') },
      installDir: undefined,
      moduleUrl: pathToFileURL(join(scratch, 'nowhere', 'lib', 'runtime.js')).href,
    }),
    /could not load pi-ai's generated catalog/,
  )
})

test('loading returns the mutable catalog and never imports a bare pi-ai specifier', async () => {
  const installation = fakeInstallation('loading')
  const requested = []
  const MODELS = { acme: { 'acme-large': { id: 'acme-large' } } }
  const catalog = await loadCatalog({
    load: async (specifier) => {
      requested.push(specifier)
      return { MODELS }
    },
    resolve: () => { throw new Error('bare specifiers are not routed for a linked tree') },
    installDir: installation.installDir,
    moduleUrl: undefined,
  })
  assert.deepEqual(requested, [installation.url], 'only the catalog file is imported')
  assert.equal(requested.includes(PI_AI_PROVIDERS), false)
  assert.equal(catalog.models, MODELS)
  assert.equal(catalog.providers, undefined)
  assert.equal(catalog.source, installation.url)
})

test('a file that is not a catalog is skipped in favour of the next candidate', async () => {
  const installation = fakeInstallation('fallthrough')
  const MODELS = {}
  const catalog = await loadCatalog({
    load: async (specifier) => specifier === installation.url
      ? { notACatalog: true }
      : { MODELS },
    resolve: () => pathToFileURL(allPath).href,
    installDir: installation.installDir,
    moduleUrl: undefined,
  })
  assert.equal(catalog.source, catalogUrl)
  assert.equal(catalog.models, MODELS)
})
