# @velaros/ui

VelarOS unified UI component library: cross-project **primitives** + VelarOS **product shell**.

## Development

Run `bun run --cwd packages/ui dev` from the repository root to start the standalone browser component library. Pass `-- --no-open` to skip opening the browser automatically.

## Responsibility

This package owns reusable UI primitives, product-level VelarOS shell components, shared CSS component classes, and design token CSS for renderer surfaces. It must stay independent from renderer features, IPC, storage, and app-specific business models.

## Public Imports

- `@velaros/ui` — all components
- `@velaros/ui/*` — package export pattern for subpath imports under `dist/*`
- `@velaros/ui/primitives/*` — Button, Dialog, Stack, forms, overlays, …
- `@velaros/ui/product/*` — AppShell, ActionCard, Settings, …
- `@velaros/ui/product/menus/BusinessCascadingMenu` — Desktop 与 Workbench 共用的无状态产品级菜单组合
- `@velaros/ui/product/layout/TopBarControlFrame` — 两款产品各自组合动作与状态的共享顶栏视觉框架
- `@velaros/ui/hooks/usePointerResize` — Desktop 与 Workbench 共用的无状态拖拽缩放控制器
- `@velaros/ui/lib/cn` — class name helper (clsx only)
- `@velaros/ui/styles/tokens/design-tokens.css`
- `@velaros/ui/styles/tokens/theme-light.css`
- `@velaros/ui/styles/tokens/theme-dark.css`
- `@velaros/ui/styles/components/index.css`
- `@velaros/ui/styles/components/product.css`

## CSS naming

Global component classes use the **`.velar-{component}[-{modifier}]`** namespace:

- Block: `.velar-button`
- Variant: `.velar-button-variant-outline`
- Size: `.velar-button-size-sm`

Component library CSS is **pure CSS + design tokens** (no Tailwind `@apply`). Files are marked `/* @velaros-no-tailwind */`.

## Design tokens

Token entry: `styles/tokens/design-tokens.css` (imports `theme-light.css` + `theme-dark.css`).

| Family   | Prefix                                                            | Purpose                |
| -------- | ----------------------------------------------------------------- | ---------------------- |
| Semantic | `--background`, `--foreground`, `--border`                        | Surfaces and text      |
| UI base  | `--ui-radius-*`, `--ui-space-*`, `--ui-border-*`, `--ui-shadow-*` | Layout and chrome      |
| Status   | `--status-*`                                                      | Badges, alerts         |
| Theme    | `[data-theme="light"]` / `[data-theme="dark"]`                    | Future theme switching |

## Example

```tsx
import { Button, Stack, ActionCard } from '@velaros/ui'
import '@velaros/ui/styles/tokens/design-tokens.css'
import '@velaros/ui/styles/components/index.css'
import '@velaros/ui/styles/components/product.css'
```

## Boundary

This package must not import renderer features, IPC, or app-specific business models. Business UI that is
shared only inside the current Desktop can remain in `src/renderer/src/components/business/`. UI shared by
independent VelarOS products must first be detached from Desktop stores and transport, then promoted into this
versioned component library (or a future product-level package such as `agent-ui`). Desktop and Workbench must
not import each other's pages or feature implementations.
