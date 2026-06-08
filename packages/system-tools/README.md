# @velaros/system-tools

## Responsibility

`@velaros/system-tools` owns agent-facing tools for system overview, **atomic filesystem operations outside the workspace**, project discovery, project runtime diagnosis, system command execution, open ports, workspace roots, shell environment refresh, local app/path opening, and dev-workbench controls.

## Public Imports

- `@velaros/system-tools`
- `@velaros/system-tools/cli`

## Boundary

This package must not depend on `@velaros/agent-runtime`, Desktop IPC, Electron APIs, or renderer UI. It defines tools over injected system/workspace/dev-workbench APIs; the host owns actual OS integration and policy.

## Example

```ts
import { systemTools } from '@velaros/system-tools'
```
