/**
 * Runtime discovery of pi-ai's generated catalog.
 *
 * The catalog the Harness resolves models from is a data module
 * (`models.generated.js`) inside the installed pi-ai package. It is not part of
 * pi-ai's export map, so the plugin reaches it by file URL: the one derived from
 * the module the Harness resolves, the one beside `DSH_INSTALL_DIR`, or the one
 * in the `node_modules` tree above this module.
 *
 * Discovery deliberately never imports a bare `@earendil-works/pi-ai` specifier.
 * A plugin installed from a local directory is a symlink into a tree outside the
 * profile, and the Harness routes a linked tree's bare specifiers to the
 * installation only when that tree declares the package as a peer dependency.
 * Importing the file URL instead works for linked, hoisted, and copied installs
 * alike, and resolves to the same module instance as `llm-pi-ai`'s import.
 *
 * Resolution is injected so the derivation is testable without an installation;
 * the runtime path is the default.
 *
 * @module dsh-llm-custom-models/runtime
 */

import { existsSync, realpathSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

/** Bare specifier the Harness resolves for pi-ai's provider table. */
export const PI_AI_PROVIDERS = '@earendil-works/pi-ai/providers/all'

/** Path inside the pi-ai package of the generated catalog data module. */
const GENERATED_CATALOG = join('dist', 'models.generated.js')

/** Package that reads the catalog at route resolution; its copy is the one to change. */
const CATALOG_CONSUMER = '@deepseek-ai/dsh-llm-pi-ai'

/** Convert a file URL or path to a real file URL, following symlinks when possible. */
function realFileUrl(value) {
  try {
    const path = value instanceof URL ? fileURLToPath(value) : value.startsWith('file:') ? fileURLToPath(value) : value
    return pathToFileURL(realpathSync(path)).href
  } catch {
    return undefined
  }
}

/**
 * Add the catalog candidates Node's resolution would find for a package living
 * in `startDir`: its own `node_modules` first, then each ancestor's.
 * @param startDir - directory the consuming package lives in.
 * @param add - candidate collector.
 */
function walkUp(startDir, add) {
  let dir = startDir
  while (dir !== undefined) {
    add(join(dir, 'node_modules', '@earendil-works', 'pi-ai', GENERATED_CATALOG))
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
}

/**
 * Candidate file URLs for pi-ai's generated catalog, most authoritative first.
 *
 * The first candidate is the copy `llm-pi-ai` resolves from its own directory,
 * so a second pi-ai at the top level cannot be mistaken for the one the routes
 * read. The rest cover layouts where that walk finds nothing: the module the
 * Harness resolves for `@earendil-works/pi-ai/providers/all` (also for a runtime
 * that restricts `import.meta.resolve`), the installation directory the Harness
 * exports as `DSH_INSTALL_DIR`, and the node_modules tree above this module for
 * a bundle copied into a profile.
 *
 * @param input - discovery inputs.
 * @param input.resolve - resolver for a bare specifier, returning a URL string.
 * @param input.installDir - `DSH_INSTALL_DIR`, when the runtime exports it.
 * @param input.moduleUrl - this module's URL, used for the ancestor walk.
 * @returns existing candidate URLs, deduplicated, in preference order.
 */
export function generatedCatalogCandidates({ resolve, installDir, moduleUrl }) {
  const candidates = []
  const add = (value) => {
    const url = realFileUrl(value)
    if (url !== undefined && !candidates.includes(url)) candidates.push(url)
  }
  if (typeof installDir === 'string' && installDir.length > 0) {
    // `DSH_INSTALL_DIR` names `<node_modules>/@deepseek-ai/dsh`; the consumer is
    // its sibling in that node_modules, and the catalog is resolved from the
    // consumer's directory.
    walkUp(join(installDir, '..', '..', CATALOG_CONSUMER), add)
  }
  if (resolve !== undefined) {
    try {
      const all = resolve(PI_AI_PROVIDERS)
      // `<pi-ai>/dist/providers/all.js` sits beside the generated catalog's directory.
      if (all !== undefined) add(new URL('../models.generated.js', all).href)
    } catch {
      // A linked tree has no routed bare specifier; the installation path stands.
    }
  }
  if (typeof installDir === 'string' && installDir.length > 0) walkUp(installDir, add)
  if (typeof moduleUrl === 'string') {
    let dir
    try {
      dir = dirname(fileURLToPath(moduleUrl))
    } catch {
      dir = undefined
    }
    if (dir !== undefined) walkUp(dir, add)
  }
  return candidates.filter((url) => existsSync(fileURLToPath(url)))
}

/**
 * Load pi-ai's generated catalog.
 *
 * The returned `models` object is the one `llm-pi-ai` reads at route resolution,
 * so writing into it changes what the route serves.
 *
 * @param input - loading inputs.
 * @param input.load - dynamic import seam.
 * @param input.resolve - specifier resolver seam.
 * @param input.installDir - installation directory seam.
 * @param input.moduleUrl - this module's URL, used for the ancestor walk.
 * @returns the mutable catalog and the URL it came from.
 * @throws Error when no candidate yields a model catalog object.
 */
export async function loadCatalog({ load = (specifier) => import(specifier), resolve = (specifier) => import.meta.resolve(specifier), installDir = process.env.DSH_INSTALL_DIR, moduleUrl = import.meta.url } = {}) {
  const candidates = generatedCatalogCandidates({ resolve, installDir, moduleUrl })
  for (const url of candidates) {
    let generated
    try {
      generated = await load(url)
    } catch {
      continue
    }
    const models = generated?.MODELS
    if (models !== null && typeof models === 'object') return { models, source: url }
  }
  throw new Error(
    'llm-custom-models: could not load pi-ai\'s generated catalog from the installation'
    + ` (tried ${candidates.length === 0 ? 'no candidate path' : candidates.join(', ')});`
    + ' the plugin stays loaded but describes nothing, so models missing from this pi-ai release stay unresolved',
  )
}
