# @velaros/browser-composition

## Responsibility

Own the renderer-neutral semantic state and host-rendered boundary for a controlled browser
surface.

## Public Imports

- `@velaros/browser-composition`

## Boundary

The package does not own Electron, WebView, CDP, IPC, chat sessions, navigation drivers, or
browser automation state.

- Runtime and driver primitives remain in `@velaros/browser-runtime`.
- Desktop renderer implementation lives under `src/renderer/src/runtime/browser`.
- Product consumers depend only on `ControlledBrowserSurface`.
