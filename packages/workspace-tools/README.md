# @velaros/workspace-tools

## Responsibility

`@velaros/workspace-tools` owns agent-facing workspace tools: file inspection, transaction editing, git inspection, command execution, verification, refactors, and language navigation on top of `@velaros/workspace`.

## Public Imports

- `@velaros/workspace-tools`

## Boundary

This package must not depend on `@velaros/agent-runtime`, Desktop IPC, renderer UI, or system process implementation details. It receives workspace and execution APIs through context; `@velaros/workspace` owns the kernel.

## Editing Contract

- `velaros_workspace_prepare_edit` only creates a transaction and diff; it never writes files.
- `velaros_workspace_commit_edit` is the preferred one-shot path for model edits: it prepares a transaction, validates the overlay/staged `newContent`, applies low-risk validated edits, and returns diagnostics when model review or amendment is needed.
- `velaros_workspace_amend_edit` can add one or more follow-up operations to the same transaction, so a failed model review can fix a local point instead of discarding the whole transaction.
- `Prettier` / `ESLint` are finalizers by default. `commit_edit` does not run them unless the model explicitly passes those checks.
- Model-facing descriptions and schema `.describe()` text should use names from `WorkspaceKernelToolNames`; do not hard-code retired aliases like `prepare_edit` or `list_files` in visible prompt text.

## Example

```ts
import { workspaceInspectTools, workspaceKernelTools } from '@velaros/workspace-tools'
```
