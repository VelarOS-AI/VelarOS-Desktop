# Tool Business Components

Tool business components expose reusable tool catalog and permission surfaces for settings and setup flows.

## Public Imports

Use the business component entry:

```ts
import { ToolCatalogPanel } from '@/components/business'
import type { ToolCatalogCategory } from '@/components/business'
```

Domain-specific imports are also allowed:

```ts
import { ToolCatalogPanel } from '@/components/business/tool'
```

## Rules

- Pass localized tool/category labels and permission summaries as view models.
- Keep preload calls, enabled-state persistence and IPC error handling in settings or feature hooks.
- Do not pass raw `ToolOverview` objects directly to the component.
- Keep category disclosure defaults and per-tool enabled toggles controlled by the caller's view model.

## Components

- `ToolCatalogPanel`: grouped tool catalog with permission metadata and enabled toggles.
