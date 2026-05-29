# @velaros/browser-tools

## Responsibility

`@velaros/browser-tools` owns agent-facing browser tools and browser recipes. It depends on injected browser context/runtime capabilities and exposes tool collections that a host can register with an agent runtime.

## Public Imports

- `@velaros/browser-tools`
- `@velaros/browser-tools/cli`

## Boundary

This package must not depend on `@velaros/agent-runtime` or Desktop IPC. It defines tools and their context contracts only. Runtime execution, session ownership, and UI are composed by the host.

## Example

```ts
import { browserTools } from '@velaros/browser-tools'
```
