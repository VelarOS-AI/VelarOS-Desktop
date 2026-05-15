# @velaros/ui-velar

## Responsibility

`@velaros/ui-velar` owns VelarOS product UI primitives built on `@velaros/ui-foundation`: app shell pieces, business surfaces, settings rows/cards, compact tool rows, and product CSS.

## Public Imports

- `@velaros/ui-velar`
- `@velaros/ui-velar/*`
- `@velaros/ui-velar/styles/velar-components.css`

## Boundary

This package may depend on `@velaros/ui-foundation`, but it must not import renderer app features, hooks, Desktop IPC, agent/runtime packages, or domain services. Page-specific composition stays in the renderer.

## Example

```tsx
import { AppShell, CompactToolRow } from '@velaros/ui-velar'
import '@velaros/ui-velar/styles/velar-components.css'
```
