# @velaros/ipc

Desktop app IPC 的唯一契约包。

## Responsibility

- 定义 `IpcChannel`。
- 定义 main/renderer 共享的 request、response、event 类型。
- 定义 renderer IPC client 可见的 `RendererIpcApi`。
- 定义产品聊天持久化消息外框、快照版本和时间线键；main 存储、镜像与 renderer 序列化共用。
- 持有产品聊天协议（`protocol/`）：聊天请求、流事件信封、会话载荷、Hook 事件、执行模式归一化，以及主进程的流协议工具与渲染进程的流消费器（`ChatStreamConsumer`）。它原来放在旧 `@velaros-ai/agent/protocol` 与 `agent/chat`，Platform 移除后由 Desktop 自己持有。
- 持有已断开领域的 IPC 数据形状：项目命令与 git、后台任务与命令输出、浏览器配方与站点产物、旧记忆树快照，原先借用旧 `@velaros-ai/project`、`system`、`browser`、`memory` 包。对应主进程实现已断开，接回当前 Platform 时对照新契约重新定形。

## Public Imports

- `@velaros/ipc`
- `@velaros/ipc/channels`
- `@velaros/ipc/contracts`
- `@velaros/ipc/protocol`：产品聊天协议、`chatStreamProtocol` 与 `ChatStreamConsumer`

## Boundary

- 可以依赖 `@velaros-ai/core` 的公共类型，以及 `@velaros-ai/velaros/browser/contracts` 等 Platform 可移植契约入口的类型。
- renderer 与 main 通过 typed-ipc 消费编译期契约；请求校验由主进程 IPC 边界负责。
- Electron IPC 注册与释放由 `src/main/platform/ipc` 承接，renderer 使用 `@electron-toolkit/typed-ipc`；preload 侧是宿主自持的窄桥（`src/preload/IpcBridge.ts`），不用 `@electron-toolkit/preload`。
- 不依赖 Electron、main、preload 或 renderer 实现。
- main/renderer 只能消费这里的 IPC 契约，不再从 `src/shared` 转接。

会话搜索请求、分组与命中位置由 `chatPersistenceContracts.ts` 定义。请求包含 query 和可选 limit，结果包含成员会话、文件夹以及消息的完整时间线下标，供 Desktop 历史 IPC 与 renderer 共用。
