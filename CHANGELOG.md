# Changelog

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
