# 聊天会话持久化手册

> 本文描述 **renderer 可见的** 聊天状态如何落盘与恢复；工具结果压缩策略仍见 [tool-result-compaction.md](./tool-result-compaction.md)。  
> 前端日常命令与目录规范见 [frontend-development.md](./frontend-development.md)。

## 存储分层

当前实现是 **主进程磁盘为权威**，浏览器存储 **不承担** 整份会话列表：

1. **每会话完整状态**：`manifest-v3.json` + `messages/` chunks，位于该会话的 session workspace 目录下（与 `src/main/storage/chat/StateStore.ts` 中 `ChatSessionStateFileName` 一致）。由 preload 调主进程 **异步或同步** 写入（关键会话结构变化、流式结束、unmount、`beforeunload` 等时机），内容为 renderer 拆分后的 session metadata + timeline windows。
2. **Workspace payload 附件**：`.velaros-chat-payloads.json`（大字段卸载、hydration），规则仍集中在 `chatSessionWorkspacePayloads.ts` 与主进程 `PayloadStore`。
3. **localStorage**：仅保留少量 **非会话权威** 的提示/抑制类 key（例如自动审批条相关的 suppress flag），**不**再保存 `velaros-desktop.chat.sessions.*` 式的整库会话列表。

设计目标仍是：不把超大工具结果和完整历史塞进 Chromium 存储；重启后由磁盘完整恢复。

## Renderer 启动与恢复路径

1. **`createInitialState()`**（`chatSessionPersistence.ts`）同步返回 **空壳** `ChatState`（含一个初始 session），用于首帧渲染。
2. **`loadAllSessionsFromDisk()`** 通过 `rendererIpc.chat.loadAllSessionStates` 扫描磁盘上的 `manifest-v3.json` 与 message chunks，解析后 `restoreSessionFromDisk()` 归一化（例如清空流式中的临时 runtime、关闭 `isStreaming`）。
3. Hydration hook（`useChatDiskHydrate.ts`）在用户代码路径中合并磁盘结果与当前默认策略。

从磁盘恢复的会话若带 `serializedStoredInWorkspace` / `resultStoredInWorkspace` 等标记，仍按原规则从 `.velaros-chat-payloads.json` 回填（见下文「Workspace payload」）。

## Workspace payload（`.velaros-chat-payloads.json`）

格式版本、字段与「哪些消息会把 `serialized` / 工具结果卸到文件」仍由以下模块定义：

- `src/renderer/src/hooks/chat/state/session/chatSessionWorkspacePayloads.ts`
- `src/shared/constants/workspaceVisibility.ts`
- `src/main/storage/chat/PayloadStore.ts`

当前 JSON 形状仍以文件内实现为准（`version: 2` 等）。旧版本文件通常会被忽略或按实现降级处理。

### 写入链路（摘要）

1. 用户消息、等待交互状态、检查点 / 分支结构变化：`useChatPersistence.ts` 会基于轻量 fingerprint 立即调用 `saveSessionToDisk`，避免 HMR 或重启发生在模型流结束前导致当前轮次丢失。
2. 工具流结束：`chatStreamToolState.ts` 等更新内存态 `result` / `serializedResult` / trace。
3. `useChatPersistence.ts`：在 **流式结束**、**unmount**、**beforeunload** 时继续调用 `saveSessionToDisk` / `saveSessionToDiskSync`，并调用 `persistChatSessionWorkspacePayloads*` 写入 payload 快照。
4. `stripSessionForStorage()` 等逻辑在会话对象中打标并剥离大字段，避免完整状态 JSON 膨胀；主进程只负责按 session 落盘权威文件。

### Hydration（摘要）

- `sessionNeedsWorkspacePayloadHydration()` 判断是否需要从 workspace 文件补齐用户 `serialized` 或工具 `serializedResult` / trace 展示字段。
- `rendererIpc.chat.loadChatSessionWorkspacePayloads` → `applyWorkspacePayloadSnapshotToSession()` 完成回填。
- 发送给模型前仍通过 `ensureSessionWorkspacePayloadsHydrated` 等保证历史轮次可序列化（见 `useChatExecutionActions` 与 `serializeMessages`）。

## 发送给模型的链路（不变更语义处从略）

- Renderer：`serializeMessages()` 优先复用 `message.serialized`；工具消息只带已完成块的 `serializedResult`。
- Main：`ChatMessageHelper` 等将 tool-call / tool-result整成 provider 历史；缺 `serializedResult` 时按实现报错而不回退原始大结果。

## 对模型与工作区的隔离

`.velaros-chat-payloads.json` 仍通过 visibility 规则对工作区工具「隐形」，避免被当作普通工作区文件暴露给模型（见 `workspaceVisibility.ts` 与相关 main store）。

## 设计原则（三句话）

1. **每会话完整状态以主进程落盘的 `manifest-v3.json` + chunks 为准。**
2. **大字段走 workspace payload 文件**，减轻内存与序列化体积。
3. **原始巨型 tool `result` 不做常规持久化**，保留 `serializedResult` / `displayResult` 等待办契约。
