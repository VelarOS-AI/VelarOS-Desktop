# @velaros/ipc

Desktop app IPC 的唯一契约包。

## Responsibility

- 定义 `IpcChannel`。
- 定义 main/renderer 共享的 request、response、event 类型。
- 定义 renderer IPC client 可见的 `RendererIpcApi`。

## Public Imports

- `@velaros/ipc`
- `@velaros/ipc/channels`
- `@velaros/ipc/contracts`

## Boundary

- 可以依赖 `@velaros-ai/core` 的公共类型。
- Electron IPC 注册由 `@electron-toolkit/typed-ipc` 承接；preload 侧是宿主自持的窄桥（`apps/desktop/src/preload/IpcBridge.ts`），不用 `@electron-toolkit/preload`。
- 不依赖 Electron、main、preload 或 renderer 实现。
- main/renderer 只能消费这里的 IPC 契约，不再从 `src/shared` 转接。
