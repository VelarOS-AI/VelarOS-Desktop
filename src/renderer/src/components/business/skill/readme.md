# Skill Business Components

Skill business components expose reusable skill configuration surfaces for settings and future skill-aware setup flows.

## Public Imports

Use the business component entry:

```ts
import { SkillManagementPanel } from '@/components/business'
import type { SkillManagementEditorState, SkillManagementListItem } from '@/components/business'
```

Domain-specific imports are also allowed:

```ts
import { SkillManagementPanel } from '@/components/business/skill'
```

## Rules

- Pass skill records as view models with localized labels and callbacks.
- Keep validation, persistence and IPC error normalization in the settings hook or feature layer.
- Do not bind this component directly to raw `AgentSkillConfig` mutation or preload calls.
- Keep role labels and empty/feedback text outside the component so locale behavior stays in the caller.

## Components

- `SkillManagementPanel`: two-column skill list and editor for create, edit, delete and enabled-state controls.
