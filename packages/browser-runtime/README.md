# @velaros/browser-runtime

## Responsibility

`@velaros/browser-runtime` owns browser automation runtime primitives: page inspection/evaluation scripts, navigation/session management, diagnostics recording, target action helpers, browser workspace artifact management, and the page driver boundary shared by embedded and external browser hosts.

## Public Imports

- `@velaros/browser-runtime`

## Boundary

This package may contain Electron-backed browser runtime code. Browser automation should pass through `BrowserPageDriver` where possible so the same inspection/action protocol can run on embedded WebView and external browser drivers such as `CdpBrowserPageDriver`. Existing external CDP hosts should connect through `CdpWebSocketTransport` or `CdpBrowserPageDriver.connect(webSocketDebuggerUrl)`. Fresh external Chrome/Chromium windows should launch through `CdpExternalBrowserLauncher`, which reads `DevToolsActivePort`, selects a page target from `/json/list`, and returns a page driver plus a host disposal function. External CDP page driver disposal only closes the current page connection; runtime/session disposal owns the launched browser process and temporary profile cleanup. External CDP target switching reconnects the page driver by target id while preserving the browser host. External CDP drivers may expose browser-level capabilities such as cookie jar reads, target inventory reads, target switching, network diagnostics/request detail/body reads, downloads, PDF export, and file upload behind optional `BrowserPageDriver` methods. It must not register agent tools, own Desktop IPC, own chat/session orchestration, or import renderer code. Agent-facing tools live in `@velaros/browser-tools`; host composition lives in `src/main`.

## Example

```ts
import { BrowserSessionManager, CdpExternalBrowserLauncher, ElectronBrowserRuntime, type BrowserPageDriver } from '@velaros/browser-runtime'
```
