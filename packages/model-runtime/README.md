# @velaros/model-runtime

## Responsibility

`@velaros/model-runtime` owns model provider adapters, model registry behavior, AirJelly gateway access, gateway session signing, and runtime model resolution.

## Public Imports

- `@velaros/model-runtime`

## Boundary

This package must not own chat UI, agent loops, Desktop config persistence, IPC, or tool registration. The host provides config and chooses how resolved models are wired into an agent runtime.

## Example

```ts
import { AgentModelRuntime, modelAdapterRegistry } from '@velaros/model-runtime'
```
