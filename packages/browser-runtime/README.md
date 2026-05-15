# @velaros/browser-runtime

## Responsibility

`@velaros/browser-runtime` owns browser automation runtime primitives: page inspection/evaluation scripts, navigation/session management, diagnostics recording, target action helpers, and browser workspace artifact management.

## Public Imports

- `@velaros/browser-runtime`

## Boundary

This package may contain Electron-backed browser runtime code. It must not register agent tools, own Desktop IPC, own chat/session orchestration, or import renderer code. Agent-facing tools live in `@velaros/browser-tools`; host composition lives in `src/main`.

## Example

```ts
import { BrowserSessionManager, ElectronBrowserRuntime } from '@velaros/browser-runtime'
```
