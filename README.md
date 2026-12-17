# dsh-llm-custom-models

A DeepSeek Harness (DSH) bundle that lets `llm-pi-ai` serve models the installed
`@earendil-works/pi-ai` catalog predates — without repointing a route's wire
protocol and without a second provider plugin.

```
llm-pi-ai: provider "opencode-go" model "muse-ember-1.1-free" needs an api; the
installed catalog does not describe it, so set the route's api to the wire
protocol its endpoint speaks
```

## Why that error exists

`llm-pi-ai` materializes every route model from pi-ai's generated catalog: the
catalog supplies the model's wire protocol (`api`), endpoint, context window,
output cap, modalities, and reasoning map. A model id the installed pi-ai
release does not know has none of those, so route resolution refuses it and
suggests one route-level `api`.

That suggestion works only for a single-protocol route. `opencode-go` serves
several protocols on one provider, so one route-level `api` would repoint every
model it already serves — `deepseek-v4.1-flash` speaks `openai-completions`
while `muse-ember-1.1-free` speaks `openai-responses`, on the same base URL.

## What this plugin does

It describes the missing models in the installed pi-ai catalog itself, before
`llm-pi-ai` resolves any route:

- route resolution now finds the model's real `api`, endpoint, capacities,
  modalities, and compatibility flags;
- the model appears in model selectors and in a catalog route's
  "fetch available models" list;
- an `llm-pi-ai` `models:` entry that names the id resolves instead of failing.

Nothing is proxied. Requests still go through `llm-pi-ai` and pi-ai's own
provider implementation; there are no extra network calls.

The bundle patch also makes `llm-pi-ai` require the `customModelCatalog` service
this plugin provides, so the catalog is always described before route resolution
runs, whatever order the loader mounts rows in.

The plugin reads the pi-ai copy `llm-pi-ai` resolves from its own directory, so
it works for a bundle copied into the profile and for one installed from a local
directory (a linked checkout), and a second pi-ai version at the top level is
never mistaken for the one the routes read. It needs no `peerDependencies` entry
to do that.

## Builtins

Shipped descriptions, taken from the model's pi.dev catalog page:

| Provider | Model | Protocol | Endpoint | Context | Max output | Input | Reasoning |
|---|---|---|---|---|---|---|---|
| `opencode-go` | `muse-ember-1.1-free` | `openai-responses` | `https://opencode.ai/inference/go/openai/v1` | 1,048,576 | 270,000 | text, image | yes |
| `opencode` | `muse-ember-1.1-free` | `openai-responses` | `https://opencode.ai/inference/openai/v1` | 1,048,576 | 270,000 | text, image | yes |

A builtin whose id the installed catalog already lists is skipped, so these
become inert after a pi-ai upgrade ships the model. pi-ai 1.10 already ships
both, so on a current Harness the plugin describes nothing until you add a
model of your own through `providers` (see [Configure](#configure)).

## Install

From the Harness **Plugins** page, choose **Add plugin**, and either point it at
a local checkout (a local directory install links the checkout) or install the
published bundle:

```sh
dsh plugin --profile web add github:anthony1x6000/dsh-llm-custom-models#main
```

The page then lists one bundle row, **Custom model catalog**. Enable it if the
page offers **Enable now**, then **restart DSH**: the bundle's patch
makes `llm-pi-ai` wait for this plugin's service at activation, so a Harness
that was already running needs one boot cycle with the plugin in place.

> **Disable the bundle, not the row.** The bundle patch makes `llm-pi-ai` require
> this plugin's `customModelCatalog` service. Disabling only the
> `llm-custom-models` row leaves that requirement without a provider, and
> `llm-pi-ai` stays pending with no model routes. Removing or disabling the
> whole bundle removes the requirement with it.

> **Turning it off is not instant.** Descriptions are written into pi-ai's
> in-memory catalog for the current process. Disabling the bundle stops new
> writes, but models it already described stay selectable until the Harness
> restarts; after a restart without the bundle they are gone.

## Uninstall

Remove the bundle on the **Plugins** page, then restart:

```sh
dsh plugin --profile web remove dsh-llm-custom-models
```

Nothing is written to the pi-ai package on disk, so the restart is the whole
cleanup. Your own `config` in the profile patch is yours to delete separately.

## Configure

The row's `config` lives in your profile's patch file,
`~/.dsh/profiles/<profile>/cordis.patch.yml` (for the `web` profile:
`~/.dsh/profiles/web/cordis.patch.yml`). Add your own row that targets the
bundle's row id, and restart DSH to apply it:

```yaml
- id: llm-custom-models
  name: 'dsh-llm-custom-models'
  config:
    builtins: true      # ship the known gaps above (default true)
    override: false     # true: replace a model the installed catalog already lists
    providers:
      opencode-go:
        # Defaults for every model below; each entry may override any field.
        api: openai-responses
        baseUrl: https://opencode.ai/inference/go/openai/v1
        contextWindow: 1048576
        maxTokens: 270000
        input: [text, image]
        reasoning: true
        models:
          next-model-free:
            name: Next Model Free
```

Editing the bundle's own `cordis.patch.yml` also works, but an upgrade replaces
it; a row in your profile patch survives.

Precedence per field: the **model entry**, then the **builtin** for that id,
then the **provider block**, then — only with `override: true` — the catalog
entry being replaced, then the route's installed models when they leave exactly
one answer. So an override that corrects `maxTokens` keeps the protocol,
endpoint, and other capacities of the entry it replaces. More examples are in
[docs/EXAMPLES.md](docs/EXAMPLES.md).

### Provider block and model entry fields

| Field | Meaning |
|---|---|
| `api` | Wire protocol: `openai-completions`, `openai-responses`, `anthropic-messages`, or `google-generative-ai`. Required unless the provider's installed models use exactly one protocol. |
| `baseUrl` | Absolute http(s) endpoint. Defaults to the endpoint the provider's installed models speaking the same `api` share. |
| `contextWindow`, `maxTokens` | Positive integers. Omitted values fall back to the route's configured defaults (1,000,000 / 128,000 in `llm-pi-ai`). |
| `input` | `[text, image]` subset. Omitted keeps the route's `defaultInput` (`text`). |
| `reasoning` | `true`/`false`. `false` is the resolver default. |
| `thinkingLevelMap` | Map `off`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max` to a wire value, or `null` for unsupported. |
| `cost`, `compat`, `headers`, `inputLimits` | Passed through to the catalog entry as written (merged over the replaced entry for an override). |
| `name` | Display name; defaults to the model id. |

Config mistakes never break the Harness: every unusable entry is logged
(`llm-custom-models: …`) and skipped, and the plugin still provides its service
so `llm-pi-ai` activates normally. A config that describes nothing logs
`nothing to describe; N model(s) are already in the installed catalog` instead
of passing silently.

## Limitations

- **Host-only.** Configuration is YAML in the plugin row; there is no editor for
  it on the Models page.
- **The Models page shows the result, not this config.** The page can list the
  described models and add them to a route, but an entry it writes is a plain
  `models:` item with no `api` and no `baseURL`. Such an entry resolves only
  while this plugin describes that id — that is the point of the plugin, but it
  also means the entry does not stand on its own after the bundle is removed.
  Use the YAML row when the description has to outlive the plugin's config.
- **A route that pins `models:` lists only those ids.** The description makes
  those ids resolvable; it does not add every described model to every route.
  A route without a `models:` list shows everything its catalog serves.
- **Catalog routes only.** A provider the installed pi-ai catalog does not ship
  (a gateway, a self-hosted server) is already fully declarable in `llm-pi-ai`
  with a route `api`, `baseURL`, and `models`; this plugin reports that instead
  of describing models for it.
- **In-process description.** The pi-ai package on disk is untouched; each boot
  re-describes the catalog.
- **Bundle-level dependency.** The patch makes `llm-pi-ai` require this plugin's
  service. Disable or remove the whole bundle rather than only the
  `llm-custom-models` row, or `llm-pi-ai` stays pending with no model routes.
- **Data is a snapshot of pi.dev.** When upstream changes a model's endpoint or
  limits, update this plugin or use `override: true` with corrected fields.
- `image` input is a claim about the endpoint, not a check of it: a model
  declared with images its endpoint refuses fails at the provider, mid-turn.

## Verify it works

1. **Plugins** lists a row titled "Custom model catalog" with this bundle's icon.
2. The model picker for `opencode-go` offers *Muse Ember 1.1 Free* (a route
   that pins its own `models:` list offers only those ids).
3. With the shipped builtins already present in pi-ai 1.10, the Harness log
   contains `llm-custom-models: nothing to describe; 2 model(s) are already in
   the installed catalog`. Point `providers` at a model your pi-ai release
   predates and the log lists what it described instead.
4. Re-check the `llm-pi-ai` config that produced the original error: the entry
   now resolves, and `muse-ember-1.1-free` can be selected or sent directly.

## Development

```sh
npm test
```

`node --test test/*.test.mjs` runs the same suite when npm is not installed.

The integration and live-boot tests run against the installed Harness when
`DSH_INSTALL_DIR` is set (it always is inside a Harness process); otherwise they
are skipped. They reproduce the reported `needs an api` failure with the real
installed `llm-pi-ai` resolver, then assert the same resolver serves the model
after the catalog is described — once with the bundle copied into a profile-like
`node_modules`, once with it linked from a checkout, which is the install shape
where a bare pi-ai import would not resolve at all.
