# Changelog

## 1.1.1

- Resolve the catalog from the directory `llm-pi-ai` resolves it in, so a
  second pi-ai version installed at the top level cannot receive descriptions
  that nothing reads.

## 1.1.0

- Work when installed from a local directory (a linked checkout) as well as
  when copied into a profile: the catalog is found by file URL instead of a
  bare `@earendil-works/pi-ai` import, which the Harness only routes for a
  linked tree that declares the package as a peer dependency.
- `override: true` now inherits every field the replacement does not restate,
  so correcting one capacity no longer drops the model's protocol and endpoint.
- Declare the DSH runtime range (`engines.dsh`), so the plugin manager refuses an
  installation on a runtime whose loader or pi-ai layout it was not built for.
- Log a summary when config describes nothing, and the reason for each skipped
  entry, instead of reporting success by silence.
- Leave the `llm-custom-models:` prefix to the logger; the planner reports bare
  messages.
- Redraw the icon as 36×36 transparent artwork, as Plugin Manager draws its own
  tile.
- Docs: correct the installed `deepseek` endpoint, state that disabling the
  bundle does not undo descriptions until a restart, and give the exact profile
  patch path plus uninstall steps.

## 1.0.0

- Describe models the installed pi-ai catalog predates, straight in that
  catalog, so `llm-pi-ai` resolves them on the route that already serves their
  endpoint instead of failing with `needs an api`.
- Ship Muse Ember 1.1 Free for `opencode-go` and `opencode` as builtins
  (`openai-responses`, 1,048,576 context, 270,000 output, text + image,
  reasoning).
- Make `llm-pi-ai` wait for the catalog service through the bundle patch, so
  route resolution always runs after the description regardless of mount order.
- Config-driven supplements with provider-wide defaults, catalog inference for
  an unambiguous protocol/endpoint, and opt-in `override` for existing entries.
- Never fatal: unusable entries are logged and skipped, and the service is
  provided even when the catalog cannot be loaded.
