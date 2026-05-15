# @velaros/ui-foundation

## Responsibility

`@velaros/ui-foundation` owns VelarOS-agnostic React primitives, component CSS, design tokens, and small display utilities. It is the base UI package and must be reusable outside the VelarOS product shell.

## Public Imports

- `@velaros/ui-foundation`
- `@velaros/ui-foundation/*`
- `@velaros/ui-foundation/styles/design-tokens.css`
- `@velaros/ui-foundation/styles/components.css`

## Boundary

This package must not import app features, renderer hooks, Desktop IPC, product-specific VelarOS shell components, or business data models. Product-specific components belong in `@velaros/ui-velar` or the renderer app.

## Example

```tsx
import { Button, Stack } from '@velaros/ui-foundation'
import '@velaros/ui-foundation/styles/design-tokens.css'
import '@velaros/ui-foundation/styles/components.css'
```
