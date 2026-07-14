# @velaros/agent-runtime

## Responsibility

`@velaros/agent-runtime` owns host-agnostic agent execution: loop runners, prompt state, role routing, orchestration policy, execution ledgers, team planning, tool registry/executor helpers, reminders, and runtime event contracts.

## Public Imports

- `@velaros/agent-runtime`

## Boundary

This package is not the Desktop app and is not a dumping ground for feature modules. It must not own memory/knowledge indexing, model provider adapters, browser implementation, office tools, workspace kernel logic, Electron transport, Desktop config, IPC, renderer UI, or app-private manifests. Hosts compose this runtime from `src/main` or their own integration layer.

## Example

```ts
import { QueryLoop, ToolRegistryHelper } from '@velaros/agent-runtime'
```
