# IPC 与 Preload 边界

## 模块范围

- Feature IPC：`src/main/chat/Ipc.ts`、`config/Ipc.ts`、`knowledge/Ipc.ts`、`memory/Ipc.ts`、`model/Ipc.ts`、`selfIteration/Ipc.ts`、`system/Ipc.ts`、`tools/Ipc.ts`、`workspace/Ipc.ts`
- IPC 基类：`src/main/ipc/Base.ts`、`src/main/Ipc.ts`
- Preload：`src/preload/**`
- 协议：`src/shared/constants/ipc.ts`、`src/shared/ipc-contracts.ts`、`src/shared/types/**`

## 职责

- IPC adapter 只做 channel 注册、参数归一化、窗口/session 解析和 service 调用。
- `IpcEndpoint` 负责 `ipcMain.handle` 注册、重复注册保护和 Result 包装。
- preload 安全暴露 renderer API。
- shared 定义跨端 channel、DTO 和事件。

## 不负责

- IPC 不承载业务规则。
- preload 不访问 main domain/storage/service。
- shared 不依赖 Node/Electron/main-only API。

## 主流程

```text
renderer
  -> preload exposed API
  -> IpcChannel.*
  -> feature Ipc.register()
  -> feature Service.handleXxx()
  -> runtime / domain / package
```

## 扩展点

- 新增 channel：先改 shared channel/DTO，再改 feature IPC、preload、renderer 调用。
- 新增 system IPC：落到 `src/main/system/Ipc.ts`，service/domain 逻辑仍留在 system service/domain。
- 新增 raw/stream 通道：确认不能用普通 `handleResult` 后再加。

## 测试锚点

- `bun run check:architecture`
- shared 协议变更对应 `src/test/shared/**`
- feature 行为由 service/domain 测试覆盖。
