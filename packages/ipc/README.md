# @velaros/ipc

Desktop app IPC 的唯一契约包。

## Responsibility

- 定义 `IpcChannel`。
- 定义 main/renderer 共享的 request、response、event 类型。
- 定义 preload 与 renderer 共用的 `RendererIpcBridge`，以及业务调用方可见的 `RendererIpcApi`。
- 定义产品聊天持久化消息外框、快照版本和时间线键；main 存储、镜像与 renderer 序列化共用。
- 持有产品聊天协议（`protocol/`）：聊天请求、流事件信封、会话载荷、Hook 事件、执行模式归一化，以及主进程的流协议工具与渲染进程的流消费器（`ChatStreamConsumer`）。

## Public Imports

- `@velaros/ipc`
- `@velaros/ipc/feature-actions` 提供动作请求、回执以及主进程和界面共用的动作可用性判断。
- `@velaros/ipc/feature-contract` 导出 Platform v2 作者清单类型和可移植校验 SDK，来源与生成命令位于快照文件头。
- `@velaros/ipc/protocol`：产品聊天协议、流事件纯函数与 `ChatStreamConsumer`

本包不构建：exports 直接指向 `src`，主进程、preload 与渲染进程的构建都把它当源码打进去（tsconfig 的 `@velaros/ipc` 别名也指向 `src`），类型检查归 node 分区。

## Boundary

- 可以依赖 `@velaros-ai/core` 的公共类型，以及 `@velaros-ai/velaros/browser/contracts` 等 Platform 可移植契约入口的类型。
- renderer 与 main 直接消费同一份通道与编译期契约；请求校验由主进程 IPC 边界负责。
- Electron IPC 适配器在 `src/main/adapters/ipc`，统一在 `src/main/bootstrap/ipc.ts` 注册与释放；preload 侧的 `src/preload/IpcBridge.ts` 实现窄桥，订阅只交付产品载荷，不暴露 Electron 事件或原始 `ipcRenderer`；renderer 直接按此合同调用。
- 不依赖 Electron、main、preload 或 renderer 实现。
- main/renderer 只能消费这里的 IPC 契约，不再从 `src/shared` 转接。

会话搜索请求、分组与命中位置由 `chatPersistenceContracts.ts` 定义。请求包含 query 和可选 limit，结果包含成员会话、文件夹以及消息的完整时间线下标，供 Desktop 历史 IPC 与 renderer 共用。
