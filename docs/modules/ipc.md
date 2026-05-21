# IPC 与 Preload 边界

## 模块范围

- Feature IPC：`src/main/chat/Ipc.ts`、`config/Ipc.ts`、`knowledge/Ipc.ts`、`memory/Ipc.ts`、`model/Ipc.ts`、`selfIteration/Ipc.ts`、`system/Ipc.ts`、`tools/Ipc.ts`、`workspace/Ipc.ts`
- IPC 基类：`src/main/ipc/Base.ts`、`src/main/Ipc.ts`
- Preload：`src/preload/**`
- Renderer IPC facade：`src/renderer/src/ipc/**`
- 协议包：`packages/ipc/src/channels.ts`、`packages/ipc/src/contracts.ts`、`packages/ipc/src/rendererIpcContract.ts`
- 业务 DTO：优先来自 `@velaros/core` 或对应能力 package，IPC 包只聚合通道 contract。
- IPC npm 管理层：`@electron-toolkit/typed-ipc` 负责 main 注册和 main-to-renderer event 发送；`@electron-toolkit/preload` 负责 preload 侧 Electron IPC 原语。

## 职责

- IPC adapter 只做 channel 注册、参数归一化、窗口/session 解析和 service 调用。
- `IpcEndpoint` 负责通过 `typedIpc.main` 注册 handler、重复注册保护和 Result 包装。
- preload 只安全暴露 `@electron-toolkit/preload` 的 `electronAPI` 到 `Window.electron`。
- renderer 业务代码不直接调用 `window.electron` 或旧 preload API；统一通过 `rendererIpc.<domain>` 分组对象表访问 IPC。
- `@velaros/ipc` 定义跨端 channel、request/response/event contract 和 renderer IPC client contract。

## 不负责

- IPC 不承载业务规则。
- preload 不访问 main domain/storage/service。
- shared 不依赖 Node/Electron/main-only API。

## 主流程

```text
renderer
  -> rendererIpc.<domain> object table
  -> @electron-toolkit/typed-ipc renderer emitter/listener
  -> Window.electron from @electron-toolkit/preload
  -> IpcChannel.*
  -> @electron-toolkit/typed-ipc main listener
  -> feature Ipc.register()
  -> feature Service.handleXxx()
  -> runtime / domain / package
```

## 扩展点

- 新增 channel：先改 `packages/ipc/src/channels.ts` 和 `packages/ipc/src/contracts.ts`，再改 feature IPC、`rendererIpc` 分组对象表和 renderer 调用。
- 新增 system IPC：落到 `src/main/system/Ipc.ts`，service/domain 逻辑仍留在 system service/domain。
- 新增 raw/stream 通道：确认不能用普通 `handleResult` 后再加。

## 测试锚点

- `bun run scripts:run check:architecture`
- IPC 协议变更对应 main/renderer IPC wiring 测试或架构检查。
- feature 行为由 service/domain 测试覆盖。
