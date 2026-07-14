# @velaros/system-tools

## Responsibility

`@velaros/system-tools` owns the package-level system kernel contract and the default agent-facing system tools.

The default `systemTools` surface is intentionally small and primitive:

- `read` / `write` / `edit`
- `list` / `grep`
- `bash`
- `ps`
- `open`
- `get_system_overview`
- `workspace_roots`

High-level project discovery, runtime diagnosis, and split open/runtime tools live behind `systemExtensionTools` for hosts that explicitly want that larger surface. The old `atomic_*` aliases are retired; use the primitive names above.

## Public Imports

- `@velaros/system-tools`
- `@velaros/system-tools/cli`

## Boundary

This package must not depend on `@velaros/agent-runtime`, Desktop IPC, Electron APIs, or renderer UI. It defines tools over injected system/workspace/dev-workbench APIs; the host owns actual OS integration and policy.

The package also ships a local Node.js `SystemKernel` implementation for CLI and tests. Electron hosts can adapt their richer domain service to the same `SystemToolSystemApi` contract.

## Example

```ts
import { createLocalSystemKernel, systemTools } from '@velaros/system-tools'
```
