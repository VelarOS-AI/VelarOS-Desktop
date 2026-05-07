# Model Business Components

Model business components expose reusable model-selection and provider-configuration surfaces used by chat, dev console and settings.

## Public Imports

Use the business component entry:

```ts
import {
  ModelProviderConfigCard,
  ModelSettingsStatusBlock,
  ModelSelectionControl,
  TeamModelMatrixCard,
} from '@/components/business'
import type { ModelProviderConfigCardControl, ModelSelectionOption } from '@/components/business'
```

Domain-specific imports are also allowed:

```ts
import {
  ModelProviderConfigCard,
  ModelSettingsStatusBlock,
  ModelSelectionControl,
  TeamModelMatrixCard,
} from '@/components/business/model'
```

## Rules

- Pass stable model options from feature hooks or settings state.
- Keep provider/model persistence and validation side effects outside the component.
- Pass provider config state as a view model; do not bind the component directly to preload calls or raw provider config mutation.
- Use the generic `Select` for non-model choices such as team strategy.

## Components

- `ModelSelectionControl`: compact model picker for chat, dev console and settings rows.
- `ModelProviderConfigCard`: provider, API key validation status and default model picker for setup/settings surfaces.
- `ModelSettingsStatusBlock`: compatibility note and persistence feedback for model settings.
- `TeamModelMatrixCard`: team-mode worker routing matrix for provider, model and max-step controls.
