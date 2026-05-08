# 聊天会话持久化手册

> 本文只记录聊天会话当前的持久化与恢复流程。  
> 工具结果本身如何压缩见 [tool-result-compaction.md](./tool-result-compaction.md)。

## 目标

聊天状态现在分成两层存储：

1. `localStorage` 只保留轻量 session 壳子
2. session workspace 文件只保留重放必需和 UI 恢复必需的数据

这样做的目的：

- 不让浏览器存储被大 payload 撑爆
- 不让工具大结果直接进入下一次请求上下文
- 会话重启后仍能恢复图片、工具结果摘要和模型回放串

## 当前存储面

### 1. localStorage

键：

- `velaros-desktop.chat.sessions.v1`

入口：

- `src/renderer/src/hooks/chat/state/session/chatSessionPersistence.ts`

里面保存的是轻量 session：

- 基本会话元数据
- `messages`
- `trace`
- `runtime`
- `messageRunMarkers`

不会保存的重内容：

- `turnContexts`
- `executionGraph`
- 被剥离到 workspace 的用户 `serialized`
- 被剥离到 workspace 的工具结果

### 2. session workspace payload 文件

文件名：

- `.velaros-chat-payloads.json`

路径来源：

- `src/shared/constants/workspaceVisibility.ts`
- `src/main/storage/chat/ChatSessionWorkspacePayloadStore.ts`

当前格式只认：

```json
{
  "version": 2,
  "savedAt": 1714032000000,
  "userMessages": {
    "message-id": {
      "role": "user",
      "textBlocks": ["..."],
      "imageAttachments": [],
      "toolCalls": []
    }
  },
  "toolResults": {
    "tool-call-id": {
      "serializedResult": "{\"count\":3}",
      "displayResult": {
        "count": 3
      }
    }
  }
}
```

旧版本不会迁移，读取时会直接忽略。

## 什么会被放进 workspace payload

规则集中在：

- `src/renderer/src/hooks/chat/state/session/chatSessionWorkspacePayloads.ts`

### 用户消息

只有用户消息会把 `serialized` 放进 workspace，而且必须满足以下任一条件：

- 带 `attachments`
- 带 `imageAttachments`
- `serialized.textBlocks` 和 UI 里的纯文本块不一致

普通纯文本用户消息不会额外落盘。

### 工具结果

工具结果现在只持久化两份小数据：

- `serializedResult`
- `displayResult`

其中：

- `serializedResult` 给下一次请求重放模型上下文
- `displayResult` 给 UI 和 trace/debug 恢复展示

原始大 `result` 不做常规持久化。

## 写入流程

### 1. 工具流式完成

入口：

- `src/renderer/src/hooks/chat/state/stream/chatStreamToolState.ts`

工具结束时会先写回当前 session：

- `block.result`
- `block.serializedResult`
- `trace.tool-finish.result`

这里的 `result` 还是运行态值，只服务于当前前端展示。

### 2. state 持久化触发

入口：

- `src/renderer/src/hooks/chat/runtime/hooks/useChatPersistence.ts`

行为：

1. 调 `persistState(state)` 把轻量 session 写进 `localStorage`
2. 构建 workspace payload snapshot
3. 通过 preload IPC 调主进程落盘

### 3. 剥离 session 重内容

入口：

- `stripSessionForStorage()` in `chatSessionWorkspacePayloads.ts`

行为：

- 工具 block 的 `result` / `serializedResult` 被清空
- 标记 `resultStoredInWorkspace = true`
- 用户消息的 `serialized` 被清空
- 标记 `serializedStoredInWorkspace = true`
- trace 里的 `tool-finish.result` 被清空

所以写进 `localStorage` 的对象只保留“这里需要回填”的标记，不保留真正的大 payload。

### 4. 主进程写文件

入口：

- `src/main/services/chat/ChatService.ts`
- `src/main/storage/chat/ChatSessionWorkspacePayloadStore.ts`

主进程负责：

- 按 `sessionId` 定位 session workspace
- 只写 `.velaros-chat-payloads.json`
- 空 snapshot 时删除文件

## 恢复流程

### 1. 启动先读 localStorage

入口：

- `loadInitialState()` in `chatSessionPersistence.ts`

这一阶段只能拿到轻量 session 壳子，所以部分消息会带这些标记：

- `serializedStoredInWorkspace`
- `resultStoredInWorkspace`

### 2. 识别哪些 session 需要 hydration

入口：

- `sessionNeedsWorkspacePayloadHydration()`

只要检测到：

- 用户消息缺 `serialized`
- 工具 block 缺结果
- trace 缺 `tool-finish.result`

就说明这个 session 还需要去 workspace 文件里回填。

### 3. 读取 workspace payload

入口：

- `src/renderer/src/hooks/chat/runtime/hooks/useChat.tsx`
- `window.api.loadChatSessionWorkspacePayloads`

回到主进程后走：

- `ChatSessionWorkspacePayloadStore.loadSessionPayloads(sessionId)`

如果文件不存在、JSON 解析失败，或版本不是 `2`，会返回空 snapshot。

### 4. 回填到 renderer session

入口：

- `applyWorkspacePayloadSnapshotToSession()`

回填后：

- 用户消息拿回 `serialized`
- 工具 block 拿回 `displayResult + serializedResult`
- trace 的 `tool-finish` 拿回 `displayResult`

注意：

- 回填给 UI 的不是原始大结果，而是压缩过的 `displayResult`

## 发送给模型的链路

### 1. 发送前确保已 hydration

入口：

- `src/renderer/src/hooks/chat/runtime/hooks/useChatExecutionActions.ts`

发送消息前会先调用：

- `ensureSessionWorkspacePayloadsHydrated(sessionId)`

这样可以保证：

- 历史用户消息的 `serialized` 已经到位
- 历史工具消息的 `serializedResult` 已经到位

### 2. renderer 序列化消息

入口：

- `serializeMessages()` in `chatSessionMessageState.ts`

规则：

- 用户消息优先直接复用 `message.serialized`
- 工具消息只收集已完成 block
- 发送的 tool call 只带 `serializedResult`

### 3. main 侧组装模型消息

入口：

- `src/main/services/chat/utils/ChatMessageHelper.ts`

这里会把：

- assistant 的 `tool-call`
- 对应的 `tool-result`

重建成模型所需的 message 序列。

如果缺 `serializedResult`，会直接报错，不再回退到原始结果。

## 模型透明性与隔离

`.velaros-chat-payloads.json` 虽然在 session workspace 里，但对模型透明。

规则来源：

- `src/shared/constants/workspaceVisibility.ts`
- `src/main/storage/workspace/utils/WorkspacePathHelper.ts`
- `src/main/storage/workspace/WorkspaceFileStore.ts`
- `src/main/storage/system/SystemSearchStore.ts`

效果：

- `list_files`
- `find_files`
- `search_in_files`
- `global_search`
- `read_file`
- `write_file`
- `delete_file`
- `move_file`
- `apply_patch`

都不会把这个文件当成普通工作区文件暴露给模型。

## 设计结论

当前实现的原则可以概括成三句话：

1. `localStorage` 只放轻量壳子
2. workspace payload 只放恢复必需数据
3. 原始大 `tool result` 不做常规持久化

这样既能恢复会话，又不会把本地存储和后续上下文撑爆。
