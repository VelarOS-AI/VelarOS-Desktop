# @velaros/model-runtime

## Responsibility

`@velaros/model-runtime` owns model provider adapters, model registry behavior, AirJelly gateway access, gateway session signing, runtime model resolution, and the backend auxiliary model request service.

## Public Imports

- `@velaros/model-runtime`

## Boundary

This package must not own chat UI, Desktop config persistence, IPC, or tool registration. The host provides config and chooses how resolved models are wired into an agent runtime. Backend code sends and receives auxiliary model requests through named `ModelRequestService` methods; AI SDK transport details stay in `AiSdkModelRequestTransport`.

## Example

```ts
import { AgentModelRuntime, ModelRequestService, modelAdapterRegistry } from '@velaros/model-runtime'
```
