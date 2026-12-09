# Configuration examples

Every example is the `config` of the `llm-custom-models` row in
`cordis.patch.yml`. A user patch layer replaces the bundle row's whole
`config`, so restate `builtins` when you turn it off.

## One model with an explicit protocol

The case this plugin exists for: a route that serves several protocols, and a
model row that needs its own.

```yaml
- id: llm-custom-models
  name: 'dsh-llm-custom-models'
  config:
    providers:
      opencode-go:
        models:
          muse-ember-1.1-free-fork:
            api: openai-responses
            baseUrl: https://opencode.ai/inference/go/openai/v1
            name: Muse Ember fork
            contextWindow: 1048576
            maxTokens: 270000
            input: [text]
```

## Shared defaults for a family of models

```yaml
- id: llm-custom-models
  name: 'dsh-llm-custom-models'
  config:
    providers:
      opencode-go:
        api: openai-responses
        baseUrl: https://opencode.ai/inference/go/openai/v1
        contextWindow: 1048576
        maxTokens: 270000
        input: [text, image]
        models:
          house-model-a: {}
          house-model-b:
            maxTokens: 131072
```

An empty model entry is valid: it takes every provider default.

## Relying on catalog inference

When every installed model on a route speaks one protocol and shares an
endpoint, neither `api` nor `baseUrl` is needed:

```yaml
- id: llm-custom-models
  name: 'dsh-llm-custom-models'
  config:
    providers:
      deepseek:
        models:
          deepseek-next: {}
```

`deepseek-next` inherits `openai-completions` and `https://api.deepseek.com/v1`
from the route's installed models.

## Correcting an entry the installed catalog already lists

`override: true` replaces the catalog entry instead of skipping the id. Use it
sparingly: it shadows upstream data until the plugin is disabled.

```yaml
- id: llm-custom-models
  name: 'dsh-llm-custom-models'
  config:
    override: true
    providers:
      opencode-go:
        models:
          deepseek-v4.1-flash:
            maxTokens: 131072
```

## Refusing everything but your own list

```yaml
- id: llm-custom-models
  name: 'dsh-llm-custom-models'
  config:
    builtins: false
    providers:
      opencode-go:
        api: openai-completions
        baseUrl: https://opencode.ai/inference/go/openai/v1
        models:
          only-this-one:
            contextWindow: 65536
            maxTokens: 8192
```

## Deciding an entry is unusable

An error is logged and only that entry is skipped; the rest of the config still
applies. Common messages:

| Message | Fix |
|---|---|
| `needs an api` | Set `providers.<route>.api` or `<entry>.api`. |
| `needs a baseUrl` | The route's installed models disagree on the endpoint; set `baseUrl` explicitly. |
| `is not in the installed pi-ai catalog` | The route is hand-declared; declare it in `llm-pi-ai`'s `providers` with its `api`, `baseURL`, and `models` instead. |
| `input must be a subset of text, image` | Modalities are `text` and `image` only. |
| `already in the installed catalog` | Informational: `override: true` shadows it. |
