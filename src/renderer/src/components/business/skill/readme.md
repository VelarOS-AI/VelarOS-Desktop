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

- `SkillManagementPanel`: single `SettingsCard` with toolbar (create), `DataTable` with **header slot** (list title + meta), sortable columns, row click to edit, inline enable switch, **client-side pagination** (`tablePagination`), and `SkillEditorDialog` for editing.
- `SkillEditorDialog`: form body for create/edit; footer delete-or-cancel and save. Typically driven by the same hook state as the panel.
