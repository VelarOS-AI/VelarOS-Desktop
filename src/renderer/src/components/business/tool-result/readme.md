# Tool Result Business Components

Tool result components are the long-term home for stable, user-facing renderers for model tool calls.

## Public Imports

Use the active summary component when a surface only needs compact tool activity:

```ts
import { ToolResultSummaryList } from '@/components/business'
import type { ToolResultSummaryItem } from '@/components/business'
```

Domain-specific imports are also allowed:

```ts
import { ToolResultSummaryList } from '@/components/business/tool-result'
```

## Current State

`ToolResultSummaryList` is active and pure display. It accepts stable view model rows and does not call preload.

The live renderer promotion is still a candidate. The implementation remains under `components/debug/toolRenders` because several renderers still own side effects such as file preview, open path and rollback actions.

The component library uses fixture-only previews to make the target surface visible without calling IPC.

## Promotion Rules

Before moving a live renderer here:

- Separate pure display from side effects.
- Move preload calls into a hook or feature adapter.
- Keep `ToolCallBlock` as the public entry for conversation rendering.
- Avoid debug-only event shape leakage into normal chat UI.

## Candidate Renderers

- Command result summary.
- File change summary.
- Plan/update progress.
- Rich output and widget previews once their contracts are stable.
