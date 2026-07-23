# @velaros/browser-core

## Responsibility

`@velaros/browser-core` owns the **host-agnostic** half of the browser runtime: the `BrowserPageDriver` contract, the CDP page driver (`CdpBrowserPageDriver` + `CdpWebSocketTransport`), the external/bundled browser launchers (`CdpExternalBrowserLauncher`, `CloakBrowserLauncher`, `CloakBrowserRuntimeResolver`), every page **script builder** (`BrowserPageScriptBuilder` and friends), the CDP network / emulation / performance-tracing controllers, the pending-events broker, the workspace artifact manager, the shared pure helpers, and the net-new `CdpBrowserRuntime` assembly. Nothing here imports Electron — not even as a type.

## Public Imports

- `@velaros/browser-core`

## Boundary

This package must never import `electron` (value or type); the arch-guard `electron` rule and the bare `require('@velaros/browser-core')` smoke test enforce that no eager host value import leaks in. The Electron half — the embedded WebContents driver (`ElectronWebContentsBrowserPageDriver`), `ElectronBrowserRuntime`, session/partition management, and the embedded branches of the three engines — lives in `@velaros/browser-runtime`, which depends on this package. Browser automation flows through `BrowserPageDriver` so the same inspection/action protocol runs on embedded WebView and external CDP drivers; the driver-based half of each engine and the `BrowserPageDriverKernel` seam are host-neutral, while the WebContents-only branches stay in the host package. CDP profile storage is keyed by member/site under a host-injected data root and never bridges an Electron partition — the two login stores are intentionally non-interoperable. This package must not register agent tools, own Desktop IPC, own chat/session orchestration, or import renderer code. Agent-facing tools live in `@velaros/browser-tools`; Electron host composition lives in `apps/desktop/src/main`.

## Example

```ts
import {
  CdpBrowserPageDriver,
  CdpExternalBrowserLauncher,
  BrowserPageScriptBuilder,
  type BrowserPageDriver,
} from '@velaros/browser-core'
```
