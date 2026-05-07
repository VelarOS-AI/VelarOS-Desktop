# IPC 与 Preload 边界

## 模块范围

- 代码目录：`src/main/ipc/**`、`src/preload/**`
- 协议目录：`src/shared/constants/ipc.ts`、`src/shared/ipc-contracts.ts`、`src/shared/types/**`
- 相关测试：协议变化通常补 `src/test/shared/**` 或调用侧测试。

## 职责

- `ipc` adapter 负责注册 `ipcMain.handle`。
- adapter 负责请求层参数校验、窗口/session 解析和 `Result.wrap` 包装。
- preload 负责安全暴露 renderer 可调用 API。
- shared 负责跨端 channel、DTO、事件和纯工具。

## 不负责

- IPC adapter 不承载业务规则。
- preload 不访问 domain、storage、service。
- shared 不依赖 main 或 renderer。
- Service 不新增 IPC 注册。

## 当前状态

`SystemIpcAdapter` 已承接 system IPC 的 `ipcMain.handle` 注册和 `Result.wrap` 包装，窗口 session 解析与 request normalization 已拆到 `SystemIpcRequestNormalizer`。System IPC handler 只接受结构化 request object；renderer 继续通过 preload façade 调用，不直接传 IPC payload。`SystemService` 只保留可单测的应用 façade 方法，新增或改动 system IPC 时继续落在 `SystemIpcAdapter`，不要把 `ipcMain` 带回 Service。

## 入口文件

- `src/main/ipc/index.ts`
- `src/main/ipc/*IpcAdapter.ts`
- `src/main/ipc/SystemIpcRequestNormalizer.ts`
- `src/preload/index.ts`
- `src/shared/constants/ipc.ts`
- `src/shared/ipc-contracts.ts`

## 主流程

```text
renderer
  -> preload exposed API
  -> IpcChannel.*
  -> *IpcAdapter.register()
  -> Service.handleXxx()
  -> domain/runtime
```

## 协议规则

- channel 名称统一放 `src/shared/constants/ipc.ts`。
- 请求/响应 DTO 放 `src/shared/types/**`，按 feature 拆分。
- renderer 只通过 preload API 调用 IPC。
- system IPC request payload 使用结构化 object，不再保留旧 string payload fallback。
- handler 返回值优先走 `Result.wrap`，避免底层异常直接透传。

## 扩展点

- 新增 channel：先改 shared channel 和 DTO，再改 adapter、preload、renderer 调用。
- 新增 stream event：同步更新 shared event 类型、main 发送点、renderer 消费状态。
- 迁移旧 handler：从 Service 移到 adapter，Service 保留纯 handle 方法。
- 调整 system IPC 请求归一化：优先改 `SystemIpcRequestNormalizer`，保持 channel、preload API 和 DTO 语义稳定。

## 测试锚点

- `bun run check:architecture`
- shared 类型或工具变更对应 `src/test/shared/**`
- 具体 feature adapter 可通过 service 层测试覆盖。

## 常见风险

- 把窗口解析、session fallback 和业务规则混在一起。
- 在 renderer 直接导入 main 类型或实现。
- 在 shared 中引用 Node/Electron/main-only API。

## 文档同步触发点

新增、删除、重命名 IPC channel、preload API、shared DTO 或 stream event 时，同步本文档、[../service-rules.md](../service-rules.md) 和相关模块文档。
