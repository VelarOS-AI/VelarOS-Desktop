# IPC 与 Preload 边界

## 模块范围

- Feature IPC：`apps/desktop/src/main/chat/Ipc.ts`、`config/Ipc.ts`、`knowledge/Ipc.ts`、`memory/Ipc.ts`、`model/Ipc.ts`、`system/Ipc.ts`、`tools/Ipc.ts`、`workspace/Ipc.ts`
- IPC 基类：`apps/desktop/src/main/ipc/Base.ts`
- Preload：`apps/desktop/src/preload/**`
- Renderer IPC facade：`apps/desktop/src/renderer/src/ipc/**`
- 协议包：`packages/ipc/src/channels.ts`、`packages/ipc/src/contracts.ts`、`packages/ipc/src/rendererIpcContract.ts`
- 业务 DTO：优先来自 `@velaros-ai/core` 或对应能力 package，IPC 包只聚合通道 contract。
- IPC npm 管理层：`@electron-toolkit/typed-ipc` 负责 main 注册和 main-to-renderer event 发送。preload 侧**不用** `@electron-toolkit/preload`：它的通用 `electronAPI` 会把裸 `ipcRenderer` 暴露给 renderer，等于绕过 channel 白名单（见 [absorption-conformance-audit.md §G](../absorption-conformance-audit.md)）。现行写法是手写窄桥 `apps/desktop/src/preload/IpcBridge.ts`，`architectureIpcChecks.mjs` 机械拦截其回潮。

## 职责

- IPC adapter 只做 channel 注册、参数归一化、窗口/session 解析和 service 调用。
- `IpcEndpoint` 负责通过 `typedIpc.main` 注册 handler、重复注册保护和 Result 包装。
- preload 只把手写窄桥 `createRendererIpcBridge(ipcRenderer)` 暴露成 `Window.electron.ipcRenderer`；未登记的 channel 在转发前抛错，不暴露裸 `ipcRenderer`。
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
  -> Window.electron.ipcRenderer（preload/IpcBridge.ts 窄桥，校验 channel 白名单）
  -> IpcChannel.*
  -> @electron-toolkit/typed-ipc main listener
  -> feature Ipc.register()
  -> feature Service.handleXxx()
  -> runtime / domain / package
```

## 扩展点

- 新增 channel：先改 `packages/ipc/src/channels.ts` 和 `packages/ipc/src/contracts.ts`，再改 feature IPC、`rendererIpc` 分组对象表和 renderer 调用。
- 新增 system IPC：落到 `apps/desktop/src/main/system/Ipc.ts`，service/domain 逻辑仍留在 system service/domain。
- 新增 raw/stream 通道：确认不能用普通 `handleResult` 后再加。

## 验证锚点

- `bun run scripts:run check:architecture`
- `bun run typecheck`
