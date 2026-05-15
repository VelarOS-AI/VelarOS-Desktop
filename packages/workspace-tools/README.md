# @velaros/workspace-tools

## Responsibility

`@velaros/workspace-tools` owns agent-facing workspace tools: file inspection, transaction editing, git inspection, command execution, verification, refactors, and language navigation on top of `@velaros/workspace`.

## Public Imports

- `@velaros/workspace-tools`

## Boundary

This package must not depend on `@velaros/agent-runtime`, Desktop IPC, renderer UI, or system process implementation details. It receives workspace and execution APIs through context; `@velaros/workspace` owns the kernel.

## Example

```ts
import { workspaceInspectTools, workspaceKernelTools } from '@velaros/workspace-tools'
```
