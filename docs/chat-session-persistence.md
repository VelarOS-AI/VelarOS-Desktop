# 聊天会话持久化手册

> 本文描述 **renderer 可见的** 聊天状态如何落盘与恢复；工具结果压缩策略仍见 [tool-result-compaction.md](./tool-result-compaction.md)。  
> 前端日常命令与目录规范见 [frontend-development.md](./frontend-development.md)。

## 存储分层

当前实现是 **主进程磁盘为权威**，浏览器存储 **不承担** 整份会话列表：

1. **每会话完整状态**：`storage/chat/sessions/<id>/archive/manifest.json` + `messages/` chunks。由 preload 调主进程 **异步或同步** 写入（关键会话结构变化、流式结束、unmount、`beforeunload` 等时机），内容为 renderer 拆分后的 session metadata + timeline windows。
2. **Workspace payload 附件**：`.velaros-chat-payloads.json`（大字段卸载、hydration），规则仍集中在 `chatSessionWorkspacePayloads.ts` 与主进程 `PayloadStore`。
3. **localStorage**：仅保留少量 **非会话权威** 的提示/抑制类 key（例如自动审批条相关的 suppress flag），**不**再保存 `velaros-desktop.chat.sessions.*` 式的整库会话列表。

设计目标仍是：不把超大工具结果和完整历史塞进 Chromium 存储；重启后由磁盘完整恢复。

## Renderer 启动与恢复路径

1. **`createInitialState()`**（`chatSessionPersistence.ts`）同步返回不含会话的空 `ChatState`，用于首帧渲染。
2. **`loadStartupSessionFromDisk()`** 先只恢复活跃会话；**`loadAllSessionsFromDisk()`** 再扫描其余 `manifest.json` 与 message chunks。解析后由 `restoreSessionFromDisk()` 归一化临时 runtime 与流式状态。
3. Hydration hook（`useChatDiskHydrate.ts`）在用户代码路径中合并磁盘结果与当前默认策略。

从磁盘恢复的会话若带 `serializedStoredInWorkspace` / `resultStoredInWorkspace` 等标记，仍按原规则从 `.velaros-chat-payloads.json` 回填（见下文「Workspace payload」）。

## Workspace payload（`.velaros-chat-payloads.json`）

格式版本、字段与「哪些消息会把 `serialized` / 工具结果卸到文件」仍由以下模块定义：

- `apps/desktop/src/renderer/src/hooks/chat/state/session/chatSessionWorkspacePayloads.ts`
- `packages/core/src/constants/workspaceVisibility.ts`
- `apps/desktop/src/main/storage/chat/PayloadStore.ts`

当前 JSON 形状以文件内实现为准。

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

1. **每会话完整状态以主进程落盘的 `manifest.json` + chunks 为准。**
2. **大字段走 workspace payload 文件**，减轻内存与序列化体积。
3. **原始巨型 tool `result` 不做常规持久化**，保留 `serializedResult` / `displayResult` 等待办契约。

## WS2 阶段 B：会话账本影子镜像（双轨、非权威）

> 权威仍是上文的 `manifest.json` + chunks；本节的账本是**旁路观察者**，为 WS2 会话权威搬迁（宪章 §14
> WS2「影子双跑 diff 一致才切写」）铺路，**不切读路径、不改 renderer、不动三 store 写路径**。

- **落点**：`ChatLedgerMirror`（`apps/desktop/src/main/chat/ledger/`）是主进程纯观察者。会话变更到达 main
  的两条路——renderer 快照保存（`Chat_SaveSessionState` 一族 → `ChatService.handleSaveSessionState[Sync]`）
  与 main 侧压缩产物（`ContextViewCompactionService` 生成压缩视图）——各加影子钩子，投影成 `SessionStore`
  树形账本 entry 追加。账本落在**数据根隔离分区 `storage/chat/ledger/<sessionId>.jsonl`**，与 `sessions/`
  分区物理隔离。
- **失败隔离**：镜像失败**只 Log 绝不抛**（`mirrorSnapshot` 恒 resolve），观察者不得影响生产路径；**惰性
  开档**（每会话首次触达才 `openOrCreate`）、**退出 flush**（`flushPendingWrites` 排空每会话写队列，每条
  append 已 fsync）、按 `ChatMessage.id` **单调去重**（append-only 账本不回改既有 entry）。
- **压缩摘要入账本**：`ContextViewCompactionService` 生成压缩视图时，经 `ChatCompactionLedgerSink` 端口把
  summary 文本 + 被折叠的源消息交给镜像，写成 `CompactionEntry`（§6「治理产物即会话数据」）——堵上「压缩
  摘要文本不持久化」的历史缺口；旧 `contextView` 机制一字不动（双轨）。
- **投影权威单源**：磁盘转换器（`tools/session-ledger-lab/legacy-converter.mjs`）与影子镜像共用同一套
  归位规则 `chatSessionLedgerProjection.ts`（§12.7 两个表示之间最多一个转换器）。
- **对账**：`bun tools/session-ledger-lab/run.mjs reconcile` 逐会话「账本重建投影（经影子代码路径）vs 现存
  快照直投」逐字节对账 + harness 级驱动影子模式代码路径（见 `tools/session-ledger-lab/README.md`）。

## WS2 阶段 C：读路径切换（读时保险，零 E2E 安全切法）

> 权威仍是 `manifest.json` + chunks；阶段 C 在 **main 侧会话加载路径**加**读时保险对照**——读账本重建投影
> 与现存快照逐字节对比，**任何 drift / 异常自动无感回落快照（旧权威）**。**renderer 一行不动、写权威不切、
> 不删任何旧路径**；数据完整性唯一不可妥协。

- **读装配器**（`SessionLedgerReadAssembler`，`apps/desktop/src/main/chat/ledger/`）：`ChatService` 的会话加载
  入口——`handleLoadAllSessionStates`（后台全量扫描，PERF GUARD 已把重活归此）与
  `handleLoadStartupSessionState`（首屏活跃会话）——各挂一次**fire-and-forget** 读对照（`scheduleLedgerReadVerification`），
  **绝不阻塞、绝不改动 serve 的负载**。对照 = 读账本 → 剔压缩 entry + 剥 `id/parentId/createdAt` 还原成 draft
  → 与现存快照经**同一投影权威**（`chatSaveSnapshotToProjectionSource` → `projectChatSessionToLedgerDrafts`）直投
  的 draft **尾对齐逐字节比**（现存快照常是活跃 timeline 尾窗，账本持全量转录，故取账本转录 draft 的尾 N 条
  对齐同一段消息后缀）。装配器**零 fs**：只读读取隔在 storage 层 `sessionLedgerReadSource.ts`（`readLedgerFile`
  纯读、`existsSync` 区分缺席，**不建档、不开 append handle**）。
- **回落矩阵**（决策 × drift）：一致 → verify 档 `served-snapshot`（权威留快照，只记账）/ authoritative 档
  `served-ledger`（把账本声明为该次读权威源，渲染负载切换属后续工作）；**drift**（`entry-count` 账本落后 /
  `content` 逐字节分歧）→ `drift-fallback`（**无论开关**一律回落快照 + `Log.error` + drift 计数）；**异常** →
  `error-fallback`（回落 + 记账）；**缺席账本**（老会话镜像未覆盖）→ `no-ledger`（直接快照路径，**不算 drift**）；
  `off` 档 → `disabled`（零读、零开销）。
- **开关**：`system.sessionLedgerRead: 'off' | 'verify' | 'authoritative'`（宽容 schema，非法值 Normalizer 回落
  `verify`，不卡配置加载）。**默认 `verify`**——读账本对比但恒 serve 快照只记账，**生产先积累对比遥测**；切
  `authoritative` 由后续依据遥测决定（authoritative 一致时装配器声明账本权威并暴露 `ledgerEntries` 供后续
  kernel 读消费者接管，但本阶段 renderer 负载不切）。config 面见 `PersistedSystemConfigSchema.sessionLedgerRead`
  / `DefaultSystemConfig.sessionLedgerRead` / `ConfigService.getSessionLedgerReadMode()`。
- **对账遥测**：装配器持简单计数器（`totalReads` / `byDecision` / `byDrift` / `driftTotal` / 末次 drift 定位），
  经 `ChatService.handleLoadSessionDebug` 的 `ledgerRead` 字段进 `get_debug` 可见面（正式 span 归 #37）。
- **backfill**：`SessionLedgerReadAssembler` 的读对照只覆盖有账本的会话；存量老会话经**投影权威补写账本**
  （幂等：账本已有非空 entry 即跳过）见 `session-ledger-lab` 的 `readpath` 门。
- **验证**：`bun tools/session-ledger-lab/run.mjs readpath` 驱动 **真实装配器 verify 模式代码路径**——一致
  serve / authoritative 声明权威 / **人工注入 drift 自动回落** / **缺席账本回退不算 drift** / off 零读 / 尾窗
  对齐 / 遥测计数 / drift 必 `Log.error` + **backfill 幂等**（合成 + 真实会话两遍字节一致）。
