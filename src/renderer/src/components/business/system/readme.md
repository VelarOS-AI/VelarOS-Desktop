# System Business Components

System business components expose reusable settings surfaces for renderer preferences and local project setup.

## Public Imports

Use the business component entry:

```ts
import {
  DefaultEditorSelectRow,
  PermissionToggleCard,
  ProjectDiscoveryRootsPanel,
  SystemPromptAppendField,
} from '@/components/business'
import type { PermissionToggleItem, ProjectDiscoveryRootItem } from '@/components/business'
```

Domain-specific imports are also allowed:

```ts
import {
  DefaultEditorSelectRow,
  PermissionToggleCard,
  ProjectDiscoveryRootsPanel,
  SystemPromptAppendField,
} from '@/components/business/system'
```

## Rules

- Pass project discovery roots and feedback as view models.
- Keep directory picking, duplicate detection and persistence in settings or feature hooks.
- Do not call preload APIs directly from system business components.
- Keep localized labels and feedback copy in the caller.

## Components

- `DefaultEditorSelectRow`: settings row for choosing a detected default editor.
- `ProjectDiscoveryRootsPanel`: project discovery root list with add/remove actions and feedback.
- `SystemPromptAppendField`: settings row for appending user-managed system prompt text.
- `PermissionToggleCard`: grouped permission/preference toggles rendered as settings rows.
