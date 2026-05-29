# @velaros/cli

## Responsibility

`@velaros/cli` owns the unified VelarOS command-line entrypoint. It routes workspace, system, browser, office, memory, quality, and agent commands to their package-specific CLI runners or project runners.

## Public Imports

- `@velaros/cli`
- `@velaros/cli/cli`

## Boundary

This package is orchestration-only. It must not own tool implementations, storage adapters, Desktop IPC, renderer UI, or host-specific runtime state. Domain packages expose their own CLI modules; this package composes them behind one binary.

## Example

```ts
import { runVelarosCli } from '@velaros/cli'
```

```bash
velaros help
velaros agent manifest --json
velaros agent status --workspace-root . --json
```
