# @velaros/ipc

Desktop app IPC 的唯一契约包。

## Responsibility

- 定义 `IpcChannel`。
- 定义 main/preload 共享的 request、response、event 类型。
- 定义 renderer 可见的 `PreloadApi`。

## Public Imports

- `@velaros/ipc`
- `@velaros/ipc/channels`
- `@velaros/ipc/contracts`
- `@velaros/ipc/preload-api`

## Boundary

- 可以依赖 `@velaros/core` 的公共类型。
- 不依赖 Electron、main、preload 或 renderer 实现。
- main/preload/renderer 只能消费这里的 IPC 契约，不再从 `src/shared` 转接。
