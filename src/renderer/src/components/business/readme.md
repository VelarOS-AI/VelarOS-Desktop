# Business Components

Business components are reusable renderer components with product semantics. They sit between feature pages and `components/ui`.

## Public Imports

Prefer the stable business entry:

```ts
import {
  ToolResultSummaryList,
  ChatInteractionNotice,
  InteractionSuggestionCard,
  MemoryRecordList,
  ModelSelectionControl,
  ProjectDiscoveryRootsPanel,
  SessionStickyDock,
  SkillManagementPanel,
  ToolCatalogPanel,
  WorkspaceGitCommitControl,
  WorkspaceSessionControl,
} from '@/components/business'
```

Domain-specific entries are also allowed when they make ownership clearer:

```ts
import { WorkspaceSessionControl } from '@/components/business/workspace'
import { WorkspaceGitCommitControl } from '@/components/business/git'
import { MemoryRecordList } from '@/components/business/memory'
import { ModelSelectionControl } from '@/components/business/model'
import { ProjectDiscoveryRootsPanel } from '@/components/business/system'
import { SessionStickyDock } from '@/components/business/session'
import { SkillManagementPanel } from '@/components/business/skill'
import { ToolCatalogPanel } from '@/components/business/tool'
import { ToolResultSummaryList } from '@/components/business/tool-result'
```

## Rules

- Business components may use shared UI primitives.
- Business components may accept stable view models or shared DTOs.
- Business components must not import from `features/**` or `pages/**`.
- Business components must not directly call preload IPC; route side effects through existing hooks or a documented feature adapter.
- Feature and page code should not import from legacy shell/chat paths when a business component entry exists.

## Current Domains

- `workspace`: system/project/browser workspace display, add-root flow and workspace switching.
- `git`: shared branch, commit, update and upload affordance.
- `memory`: memory overview panels, record lists, detail panes and future memory affordances.
- `model`: model selection surfaces for chat, dev console and settings.
- `session`: insertable session-level cards and docks for conversation surfaces.
- `chat`: conversation notices and ActionCard suggestion shells reused across chat tool cards.
- `skill`: skill management list and editor surfaces for settings.
- `system`: project discovery and renderer preference setup surfaces.
- `tool`: grouped tool catalog and enabled-state surfaces for settings.
- `tool-result`: compact tool result summaries and stable renderers promoted out of debug surfaces.
