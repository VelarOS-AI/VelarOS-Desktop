# System Business Components

System business components expose reusable settings surfaces for renderer permissions.

## Public Imports

Use the business component entry:

```ts
import { PermissionToggleCard } from '@/components/business'
import type { PermissionToggleItem } from '@/components/business'
```

Domain-specific imports are also allowed:

```ts
import { PermissionToggleCard } from '@/components/business/system'
```

## Rules

- Do not call preload APIs directly from system business components.
- Keep localized labels and feedback copy in the caller.

## Components

- `PermissionToggleCard`: grouped permission/preference toggles rendered as settings rows.
