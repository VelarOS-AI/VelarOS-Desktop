# IPC 与 Preload 边界

## 模块范围

- 主进程 IPC 在 `src/main/platform/bootstrap/ipc.ts` 统一注册，具体适配器位于 `src/main/platform/adapters/ipc/`。
- IPC 类型、请求 schema 和通道实现随 `src/main/platform/adapters/ipc/` 管理。
- Preload：`src/preload/**`
- Renderer IPC facade：`src/renderer/src/ipc/**`
- 协议包：`packages/ipc/src/channels.ts`、`packages/ipc/src/contracts.ts`、`packages/ipc/src/rendererIpcContract.ts`
- 业务 DTO：优先来自 `@velaros-ai/core` 或对应能力 package，IPC 包只聚合通道 contract。
- Electron 请求注册与广播由 `IpcTransport` 持有；renderer 使用 `@electron-toolkit/typed-ipc`，preload 通过 `IpcBridge.ts` 暴露限定通道。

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

## 实现所有权

- `bootstrap/ipc.ts` 在组合根创建业务适配器，向 `IpcRegistry` 注入有序列表。
- 轻量领域的 `ipc.ts` 直接实现适配器并作为环境入口；业务入口 `index.ts` 保持独立。
- `IpcRegistry` 管理整组注册与逆序释放；`IpcEndpoint` 管理单个适配器的通道和错误包装。任一注册失败会回滚本轮已取得的通道。
- `IpcTransport` 持有 Electron handler/listener 的精确释放回执，单个窗口销毁不阻断广播。
- 各 IPC 所有者在本域 `requestSchemas.ts` 或轻量模块的 `utils.ts` 定义请求 schema；`ipc/utils/requestSchemas.ts` 汇总通道映射并校验参数，高风险通道必须有 schema。`ipc/utils/schemaPrimitives.ts` 保留跨域通用基础校验。
- `utils/senderPolicy.ts` 校验来源，`utils/rendererPolicy.ts` 维护应用来源与默认会话权限规则；业务消费者只从 `index.ts` 引用 IPC 基础设施。
- 应用退出在 `will-quit` 释放通道，保证窗口 `beforeunload` 阶段仍可同步保存会话。

## 主流程

```text
renderer
  -> rendererIpc.<domain> object table
  -> @electron-toolkit/typed-ipc renderer emitter/listener
  -> Window.electron.ipcRenderer（preload/IpcBridge.ts 窄桥，校验 channel 白名单）
  -> IpcChannel.*
  -> IpcTransport / IpcEndpoint
  -> feature Ipc.register()
  -> feature Service.handleXxx()
  -> runtime / domain / package
```

## 扩展点

- 新增 channel：先改 `packages/ipc/src/channels.ts` 和 `packages/ipc/src/contracts.ts`，再改 feature IPC、`rendererIpc` 分组对象表和 renderer 调用。
- IPC 跟随职责归属：应用工作区与附件由新根独立注册，浏览器、项目、系统由对应 Mod 主进程模块持有，Mod 管理由 `src/main/kernel/Ipc.ts` 持有。
- 新增 raw/stream 通道：确认不能用普通 `handleResult` 后再加。

## 验证锚点

- `bun run scripts:run check:architecture`
- `bun run typecheck`
