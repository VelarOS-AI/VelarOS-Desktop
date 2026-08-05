# 聊天会话持久化手册

> 本文描述 **renderer 可见的** 聊天状态如何落盘与恢复；工具结果压缩策略仍见 [tool-result-compaction.md](./tool-result-compaction.md)。  
> 前端日常命令与目录规范见 [frontend-development.md](./frontend-development.md)，发布基线与迁移规则见
> [storage-schema.md](./storage-schema.md)。
>
> 前三节（盘上布局 / 写路径 / 读路径）**2026-07-30 按代码逐条重写**，事实来源：
> `apps/desktop/src/main/storage/chat/{StateStore,PayloadStore,FolderRegistryStore,ActiveContextStore}.ts`、
> `apps/desktop/src/main/storage/core/PathService.ts`、
> `apps/desktop/src/renderer/src/hooks/chat/runtime/hooks/useChatPersistence.ts`。
>
> 包位置提醒：`@velaros-ai/core`、`@velaros-ai/agent` 住 **VelarOS-Platform 单仓**
> （`../VelarOS-Platform/packages/{core,agent}`）；下文 `packages/**` 路径指该仓内结构，
> `apps/desktop/**` 指本仓。

## 盘上布局：三分区与 folders.json 注册表

**主进程磁盘是唯一权威**，Chromium 存储不承担整份会话列表。布局（`storagePathService`，
`apps/desktop/src/main/storage/core/PathService.ts`；目录名常量在
`apps/desktop/src/shared/constants/storage.ts` 的 `StoragePaths`）：

```text
storage/chat/
  folders.json                       ← folder（虚拟文件夹）注册表，唯一落盘真值
  sessions/<memberSessionId>/        ← 成员会话容器；目录名 = sessionId 做文件名安全清洗，不是 hash
    archive/                         ← ① app 私有存档区（模型执行根之外）
      manifest.json                  ←   会话元数据 + timeline/chunk 索引
      messages/<hash(timelineKey)>/00000000.json …  ←  每 64 条一个 chunk
      payloads/                      ←   ChatPayloadStore 独占（见下）
      worker-threads-v1.json         ←   子 agent 线程摘要
      worker-thread-details/         ←   每线程一份，按需加载
      active-context-v1.json         ←   ActiveContextStore（plan / decision / requirement）
      context-retrieval-index.json   ←   ContextRetrievalIndexStore
    workspace/                       ← ② system 空间执行根（模型可见 scratch）
    browser/<site>/                  ← ③ 浏览器空间每站点一个 workspace
  ledger/<sessionId>.jsonl           ← WS2 影子账本 + <sessionId>.mirror.json sidecar
  execution-spans/<sessionId>.jsonl  ← 执行观测旁账本 + <sessionId>.prompts.jsonl
```

### folder 与 member session 的关系

`folders.json`（`FolderRegistryStore.ts`，schema v1）是 folder 的**唯一落盘真值**：`title` /
`titleManuallyEdited` / `isPinned` / `sidebarOrder` / `archivedAt` / `archivedMembers` /
`executionBinding` / `memberSessionIds` / `activeMemberSessionId`，加顶层 `activeFolderId`。
存量文件里的 `surfaceScope`（已删除的会话分区死轴）在归一化时**读时丢弃**，不做文件迁移：
下一次落盘自然不再出现该字段。
**成员会话的 `manifest.json` 不反范式复制这些字段**——folder 元数据改动只重写注册表一张表，不触碰任何
成员目录。注册表缺失或解析失败时 `load()` 返回 `null`，renderer 回落到「按成员的 `folderId` 分组重建」
的兜底路径，不让 folder 结构损坏拖死会话恢复。

首屏活跃会话也由注册表给出：`loadActiveMemberSessionId()` 从 `activeFolderId` 找到活跃 folder，跳过
`archivedMembers` 里的成员，返回可见的活跃成员 sessionId；活跃 folder 不可用时按顺序找第一个未归档
folder 的第一个可见成员。

### 归档的两条轴是**正交**的

`folder.archivedAt`（整条对话归档）与 `folder.archivedMembers`（对话内某几个工作区单独归档）是两件
独立的事，**各自只读写自己那一格，任何一侧都不改写另一侧**：

| 操作 | 读写 | 不碰 |
| --- | --- | --- |
| `archiveFolderInChatState` / `unarchiveFolderInChatState` | `archivedAt` | `archivedMembers`、`isPinned` |
| `archiveFolderMemberInChatState` / `unarchiveFolderMemberInChatState` | `archivedMembers` | `archivedAt` |

两轴可以共存：一条已归档的对话里仍可以有单独归档的成员，folder 恢复后它们照旧保持归档。归档页因此
按 `archivedAt` 在不在**拆两个 section**——「已归档的对话」（只做整条恢复/删除，成员行是只读预览）与
「对话内已归档的工作区」（只做按成员恢复/删除）。

> **修掉的旧行为**：`unarchiveFolderMemberInChatState` 曾在 folder 处于归档态时清空 `archivedAt` 并把
> 其余每个成员补写成一条独立成员归档。归档一条含 3 个工作区的对话、只恢复其中 1 个，另外 2 个就散成
> 独立条目，此后再没有任何操作能把这条对话作为整体恢复（folder 级恢复按钮只在整条已归档时渲染）——
> 一次界面上毫无提示的**不可逆语义降解**。`archiveFolderInChatState` 也曾写死 `isPinned: false`，让
> 「归档→恢复」变成有损往返。

存量盘上的两种形状（含上一版降解出来的那种：`archivedAt: null` + 多条成员归档）都是新模型下的合法
取值，读回来按语义解释即可，**不做文件迁移**。回归电池：
`tests/maintained/src/renderer/hooks/chat/chatWorkspaceArchiveState.test.ts`。

### 门关着不等于数据消失

空间的运行启用门（`SpaceDescriptor.runtimeGate`，如「外部智能体引擎」开关）是**可用性门**，fail 方向
是数据可见、能力拒绝（[design-principles.md §7](./design-principles.md)）。停用只收两件事：产品入口
里不再出现该空间（`listEnterableSpaces`），以及主进程拒绝执行。**已存在的 folder 照常出现在侧边栏与
归档页**，只多带一条 `SidebarFolderGroup.runtimeGate` 裁决供卡片打 disabled 徽标并引用
`SpaceRuntimeGateRemedy.settingsPath` 指路；会话打开后是只读转录（输入区由 composer 的门关提示禁用）。

> **修掉的旧行为**：会话列表切片曾按开关把带 `executionBinding` 的 folder 整个滤掉，而侧边栏与归档页
> 读的是同一份被过滤的列表——关掉开关后磁盘上完好的会话在界面上既看不到也删不掉；App 外壳还有一个
> effect 会把用户从引擎会话上强行拽到新会话。两者都已删除。回归电池：
> `tests/maintained/src/renderer/hooks/chat/spaceRuntimeGateVisibility.test.ts`。

### 三分区是物理隔离，不是规则隔离

`archive/` 在 system 执行根 `workspace/` **之外**，工作区工具根本扫不到它——不需要任何可见性白名单。
历史上那套「文件写在工作区里、再靠 `workspaceVisibility` 规则对工具隐形」的补丁（`.velaros-chat-payloads.json`
+ `packages/core/src/constants/workspaceVisibility.ts`）随落点迁移一并消失，**两者今天都不存在**。

删除会话 = `ChatStateStore.deleteSession`：`rm -r` 整个成员容器（三分区一并移除）**再加**该 sessionId
在 chat 根下的两个平行旁分区文件——`ledger/<id>.jsonl` + `<id>.mirror.json`（影子账本持**全量**转录）
与 `execution-spans/<id>.jsonl` + `<id>.prompts.jsonl`（执行观测 + 送给模型的完整上下文全文）。
只删成员容器的话，用户删掉一条敏感对话后界面干净、盘上原文与每轮 prompt 全文照旧，而这两个分区
没有任何 GC，只增不减。

删除前 `ChatService.handleDeleteSessionState` 先调 `ChatLedgerMirror.closeSession(sessionId)` 关掉
append 句柄——句柄还开着时删文件，下一次 append 会把它在盘上复活。

存量孤儿（影子双跑阶段只接了写没接删，以及删除中途崩溃的残骸）由启动期
`ChatStateStore.purgeOrphanSidePartitions()` 收敛：判据是**成员目录在不在**，不是「有没有 manifest」
（新建、尚未保存过快照的会话没有 manifest，拿它当判据会误删活会话的账本）；`sessions/` 读不动时
整体跳过。回归电池：`tests/maintained/src/main/storage/SessionSidePartitionDeletion.test.ts`。

`localStorage` 只留少量**非会话权威**的抑制/提示类 key（如
`velaros-desktop.chat.suppress-capability-auto-approval-notice.v1`、
`velaros-desktop.chat.session-workspaces.v1`），不再保存整库会话列表。

### payload blob 的物理落点

大字段由 `ChatPayloadStore.ts`（schema v3 blob 布局）独占管理，落在 `archive/payloads/` 下四个
按内容类型分的子目录，文件名是 `sha256(记录键)`：

| 子目录 | 存什么 | 键 |
| --- | --- | --- |
| `messages/user/` | 用户消息的 `serialized` | messageId |
| `messages/assistant/` | assistant 消息的 `serialized` | messageId |
| `tools/` | 工具结果 payload | toolCallId 或 `ctx-payload:` 内容寻址 ref |
| `artifacts/widgets/` | widget artifact 版本 | artifact key |

分工一句话：**`ChatStateStore` 存可见 transcript 与会话元数据，`ChatPayloadStore` 存超大/可重放的
payload**。哪些字段会被卸载由 renderer 侧
`apps/desktop/src/renderer/src/hooks/chat/state/session/chatSessionWorkspacePayloads.ts` 决定，
盘上形状以 `PayloadStore.ts` 为准。

## 写路径：写队列、并发写序与落盘时机

### renderer 侧：唯一写盘路径 + 四个独立时机

`apps/desktop/src/renderer/src/hooks/chat/runtime/hooks/useChatPersistence.ts` 是 renderer 侧
**唯一写盘路径**（会话 / folder 注册表 / payload 三样都从这里出去）。它**订阅 zustand store，不写在
React effect 里**：流式结束这类关键落点必须在状态变更那一刻判定，等到下一次渲染提交才判会漏掉「组件此刻
没挂载」的后台会话——并发跑多个会话时「跑完但从没被看过的会话答案不落盘」就是这么来的。

四个时机各自独立判定，**不能合并**：

1. **结构变化即时写**——`planImmediateChatSessionPersistence` 的轻量指纹（新消息、等待交互、检查点 /
   分支结构、workspace context、子 agent run）。这类变更不可重建，HMR 或重启发生在模型流结束前就会丢。
2. **流式下降沿**（`isStreaming` true→false）——一次 run 的最终答案，同时刷 payload 快照。
3. **folder 注册表指纹变化**——只比 `activeFolderId` + `folders` 元数据，与会话内容分表重写。
4. **卸载 / `beforeunload` 兜底**——前者异步全量，后者**必须同步**（渲染进程即将销毁，异步 IPC 送不达），
   走 `saveSessionStateSync` / `saveFolderRegistryToDiskSync` / `persistChatSessionWorkspacePayloadsSync`。

**关键不变量：磁盘水合完成前只登记指纹基线，不写盘。** 三个判定都以 `diskSessionHydrated` 为闸——水合前
内存里只有空壳/占位会话，此时任何一次「变化」都会把空状态覆盖回磁盘（最坏失败模式：用户历史被清空）。
未水合期间只更新基线并记 `changedBeforeHydration`，水合完成后补写一次。

### 主进程侧：每会话一条串行写链

`ChatStateStore` 与 `ChatPayloadStore` **各自**持一张 `sessionWriteQueues: Map<sessionId, Promise>`，
所有异步保存经 `runSerializedSessionWrite(sessionId, fn)` 入队：**同一会话的多次保存严格串行，不同会话
并行**。队列链上前序 rejection 被吞掉只为让队列续跑（两处都带 `arch-guard:silent-catch-ok` 豁免注释），
错误由各自的 awaiter 上报，不会静默。`saveSessionSync` 走同一套逻辑的同步 IO，**不入队**——它只在
`beforeunload` 触发，此时已没有后续异步写会与之竞争。

### 写放大控制（每层都先比指纹再落笔）

- **manifest**：`manifestContentFingerprint` 相同 → early return，一个字节都不写。
- **message chunk**：每 chunk 64 条，内容 SHA256 记在 `manifest.chunks[].hash`，hash 不变直接 skip；
  不再被引用的 timeline 目录整体删除。
- **worker threads**：摘要文件与详情目录各比一次 JSON hash，只重写变的那一半。
- **payload blob**：逐 blob 比 JSON 字符串，相同则 skip；snapshot 里不再引用的 blob 文件删除；四表全空
  时 `rm -r` 整个 `payloads/` 并尝试 `rmdir` 空的 `archive/`。
- **防误删**：空 timeline 快照盖到已有消息上时直接忽略并 `warn`（`shouldIgnoreDestructiveEmptySave`）。
- **原子写**：`manifest.json` / `folders.json` / worker-threads / 各 payload blob 一律走
  `writeJsonFileAtomically(Sync)`（`@velaros-ai/core/utils/FilePersistence`）。

## 读路径：启动、水合与分页

1. **首帧**：`createInitialState()`（`chatSessionPersistence.ts`）同步返回不含会话的空 `ChatState`。
2. **首屏活跃会话**：`folders.json` → `loadActiveMemberSessionId()` → `loadStartupSessionState()`
   **按 sessionId 直读那一份 manifest**。这里有一条 PERF GUARD 注释钉死：**不许**为了定位一个 manifest
   去 map 全部成员目录，否则首屏前会解析本地全部会话（数百份 manifest 时卡数秒）。
3. **后台补全**：`loadAllSessionsFromDisk()` → `loadAllSessions()` 扫 `sessions/` 全部成员目录，
   `Promise.allSettled` 逐份 rehydrate；单份 manifest 解析失败只记 `error`，不拖垮全量。
4. **窗口策略**：每条 entry 只带 timeline 尾部窗口——**≤80 条给全量，否则尾部 60 条 + `messagePaging`**。
   向上翻页走 `loadOlderMessages(beforeIndex, count)`，**对齐到 user 消息边界**，避免把
   assistant/tool 轮次从中间截断。
5. **归一化**：`restoreSessionFromDisk()` 清空流式临时 runtime、关掉 `isStreaming`。重启后**没有「续跑」
   这回事**，只有把在途状态对账成终态。timeline key 缺 `activeBranchId` 时统一回落
   `DEFAULT_ACTIVE_BRANCH_ID`（`= 'main'`，与落盘前缀 `main-<createdAt>` 兼容）。
6. **payload 水合**：`sessionNeedsWorkspacePayloadHydration()` 判断是否需要补齐用户 `serialized` 或工具
   `serializedResult` / trace 展示字段 → `rendererIpc.chat.loadChatSessionWorkspacePayloads` →
   `applyWorkspacePayloadSnapshotToSession()` 回填。发送给模型前再由
   `ensureSessionWorkspacePayloadsHydrated` 兜一次，保证历史轮次可序列化。
   > 消息上的标记字段仍叫 `serializedStoredInWorkspace` / `resultStoredInWorkspace`——**这是历史字段名，
   > 不是落点**。真实落点见上文 `archive/payloads/**`。
7. **hydration hook**：`useChatDiskHydrate.ts` 在用户代码路径中合并磁盘结果与当前默认策略，并翻起
   `diskSessionHydrated` 闸（写路径的三个判定都等它）。

## 发送给模型的链路（不变更语义处从略）

- Renderer：`serializeMessages()` 优先复用 `message.serialized`；工具消息只带已完成块的 `serializedResult`。
- Main：`ChatMessageHelper` 等将 tool-call / tool-result整成 provider 历史；缺 `serializedResult` 时按实现报错而不回退原始大结果。

## 设计原则（四句话）

1. **每会话完整状态以主进程落盘的 `manifest.json` + chunks 为准**；renderer 与 Chromium 存储都不是权威。
2. **folder 结构与会话内容分表**：`folders.json` 是 folder 的唯一真值，成员 manifest 不复制它的字段。
3. **大字段走存档区 payload blob**（`archive/payloads/{messages/user,messages/assistant,tools,artifacts/widgets}`，
   由 `apps/desktop/src/main/storage/chat/PayloadStore.ts` 独占管理），减轻内存与序列化体积；
   **隔离靠物理落点，不靠可见性规则**。
4. **原始巨型 tool `result` 不做常规持久化**，保留 `serializedResult` / `displayResult` 等待办契约。

## WS2 阶段 B：会话账本影子镜像（双轨、非权威）

> 权威仍是上文的 `manifest.json` + chunks；本节的账本是**旁路观察者**，为 WS2 会话权威搬迁（宪章 §14
> WS2「影子双跑 diff 一致才切写」）铺路，**不切读路径、不改 renderer、不动三 store 写路径**。

- **落点**：`ChatLedgerMirror`（`apps/desktop/src/main/chat/ledger/`）是主进程纯观察者。会话变更到达 main
  的两条路——renderer 快照保存（`Chat_SaveSessionState` 一族 → `ChatService.handleSaveSessionState[Sync]`）
  与 main 侧压缩产物（`ContextViewCompactionService` 生成压缩视图）——各加影子钩子，投影成 `SessionStore`
  树形账本 entry 追加。账本落在**数据根隔离分区 `storage/chat/ledger/<sessionId>.jsonl`**，与 `sessions/`
  分区物理隔离。
- **失败隔离**：镜像失败**只 Log 绝不抛**（`mirrorSnapshot` 恒 resolve），观察者不得影响生产路径；**惰性
  开档**（每会话首次触达才 `openOrCreate` + 加载 sidecar）、**退出 flush + close**（`flushPendingWrites` 排空每会话写队列
  并 `close` 关句柄 + 持久化 sidecar，每条 append 已 fsync）、按 `ChatMessage.id` **单调去重**（append-only 账本不回改既有 entry）。

### 镜像身份 sidecar + 终态门（P0 修复批，数据完整性）

去重集不再只活在内存——每会话一份 **sidecar**（`storage/chat/ledger/<sessionId>.mirror.json`，
`MutableMirrorSidecar` + `sessionLedgerSidecarStore.ts` 原子写）记录「已镜像消息 → 账本 entry id + 内容指纹」+
`ledgerEntryCount`（已确认账本总条数）。修复两处根因：

- **重启不再整窗重投（P0-1）**：`MessageEntry` 不带源消息 id，无法从磁盘账本重建 seen 集——旧实现每次重启后任一次
  保存都把尾窗快照（≤60 条）整窗重投，账本线性膨胀且被 ReadAssembler 尾对齐永久隐形（尾部恰是最新副本）。sidecar 开档
  加载重建 seen 集；**锚点追加**（只追加「窗口内最后一条已镜像消息」之后的新消息），分页载入的窗口外旧消息位于锚点之前 →
  记历史盲区 skip，**绝不乱序追加尾部**。`recordCompaction` 的 `replacedEntryIds` 经 sidecar 跨重启正确解析（不再恒空）。
- **半成品不再被首见冻结（P0-2）**：**终态门**只镜像**终态消息**——有 pending 工具调用（`isRunning` / 会话流式中且
  工具无 `result`/`error`/`finishedAt`）或流式尾条 assistant 视为非终态，不投；流结束/工具有结局后才追加，杜绝「mid-run
  保存把无工具结果的 assistant 定格 → 演化后因 seen 跳过永久缺失」。会话非流式时无果工具调用视作已终结（中止），行为不变。
- **崩溃对账**：sidecar 写与账本 append **同队列保序**（append → 登记 → 持久化 sidecar）。开档三态对账：一致（`ledgerEntryCount`
  === 账本条数且无半截尾行）直接重建；账本领先 sidecar（crash residue / 半截尾行）→ `ftruncate` 截回已确认条数；无 sidecar 但账本
  有内容（存量老账本迁移 / sidecar 越界）→ 截空重镜像（影子非权威，读对照按尾窗对齐，前缀损失自愈重积累）。
- **句柄生命周期**：空闲 LRU 驱逐（超上限关句柄 + 持久化 sidecar，再触达惰性重开；`closing` map 序列化 re-open 避免双开断言撞车），
  `mirror.close()` 挂进 `flushPendingWrites` shutdown 链。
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
  **绝不阻塞、绝不改动 serve 的负载**。对照 = 读账本 → 按 **entry 分类单源**（`classifySessionEntry` / `isSnapshotComparableEntry`，
  排除 governance 压缩/branch-summary + session-info/model-change metadata）过滤 + 剥 `id/parentId/createdAt` 还原成 draft
  → 与现存快照经**同一投影权威**（`chatSaveSnapshotToProjectionSource` → `projectChatSessionToLedgerDrafts`）直投
  的 draft **尾对齐逐字节比**（现存快照常是活跃 timeline 尾窗，账本持全量转录，故取账本转录 draft 的尾 N 条
  对齐同一段消息后缀）。装配器**零 fs**：只读读取隔在 storage 层 `sessionLedgerReadSource.ts`（`readLedgerFile`
  纯读、`existsSync` 区分缺席，**不建档、不开 append handle**）。
- **读对照竞态防护**（P1-6）：对照前 `await mirror.quiesce(sessionId)` 排空该会话在途镜像写队列，避免读到半写账本出假
  drift；只读源如实透出 `truncatedTail`（尾行截断 **≠** content drift），入 outcome 供遥测区分、不触发回落。
- **回落矩阵**（决策 × drift）：一致 → `served-snapshot`（权威恒是快照，只记账；`authoritative` 档已删，
  2026-08-06——一致时只把 decision 标成 `served-ledger` 而不改变实际 serve 的负载，是个改了也没行为的空头档）；
  **drift**（`entry-count` 账本落后 / `content` 逐字节分歧）→ `drift-fallback`（**无论开关**一律回落快照 +
  `Log.error` + drift 计数）；**异常** → `error-fallback`（回落 + 记账）；**缺席账本**（老会话镜像未覆盖）→
  `no-ledger`（直接快照路径，**不算 drift**）；`off` 档 → `disabled`（零读、零开销）。
- **开关**：`system.sessionLedgerRead: 'off' | 'verify'`（宽容 schema，非法值——含存量磁盘上的旧档
  `authoritative`——Normalizer 回落 `verify`，不卡配置加载）。**默认 `verify`**——读账本对比但恒 serve 快照
  只记账，**生产先积累对比遥测**。config 面见 `PersistedSystemConfigSchema.sessionLedgerRead` /
  `DefaultSystemConfig.sessionLedgerRead` / `ConfigService.getSessionLedgerReadMode()`。
- **对账遥测**：装配器持简单计数器（`totalReads` / `byDecision` / `byDrift` / `driftTotal` / 末次 drift 定位），
  经 `ChatService.handleLoadSessionDebug` 的 `ledgerRead` 字段进 `get_debug` 可见面（正式 span 归 #37）。
- **backfill**：`SessionLedgerReadAssembler` 的读对照只覆盖有账本的会话；存量老会话经**投影权威补写账本**
  （幂等：账本已有非空 entry 即跳过）见 `session-ledger-lab` 的 `readpath` 门。
- **验证**：`bun tools/session-ledger-lab/run.mjs readpath` 驱动 **真实装配器 verify 模式代码路径**——一致
  serve / **人工注入 drift 自动回落** / **缺席账本回退不算 drift** / off 零读 / 尾窗对齐 / 遥测计数 / drift
  必 `Log.error` + **backfill 幂等**（合成 + 真实会话两遍字节一致）。

## 会话账本引擎硬化（P1/P3 修复批）

`SessionStore`/`SessionLedger`（`@velaros-ai/agent` 的 `packages/agent/src/kernel/session-store/`）随 P0 批一并硬化：

- **尾行修复改 `ftruncate`（P1-3）**：开档检出半截尾行时，改 `truncateLedgerToEntryCount`（`completeLineByteLength` 字节级
  定位最后完整行 + `ftruncate` + `fsync`）——**只缩短文件、不触已提交字节**。旧「读全量 → `writeFile` 整文件重写」崩在
  重写中途会抹掉已 fsync 的完整后缀。同一原语复用于影子镜像 crash residue 回收与 sidecar 缺失迁移截空。
- **entry 分类单源（P1-5）**：`session-tree.ts` 立 `classifySessionEntry`（`transcript`/`governance`/`metadata`）+ 派生
  `isProviderContextEntry`（`buildContextEntries` 用，堵住 session-info 头 entry 漏进 provider 上下文）/ `isSnapshotComparableEntry`
  （ReadAssembler 影子 diff + lab reconcile 过滤共用）。杜绝散落的 `type !== 'compaction' && type !== 'session-info'` 硬编码副本。
- **并发 API 加固（P1-10）**：`branch(entryId)` 入写队列（消 append/branch 时序反转导致的分叉错位，现返回 `Promise<void>`）、
  `fork` 谱系快照在写队列内捕获；`SessionStore` 每账本文件路径**双开断言**（同一文件不得同时持有两个 append handle，close 时撤销登记）。
- **timeline key 兜底单源（P3-11）**：`activeBranchId` 缺席回落分歧（renderer `'main'` / StateStore `'active'` / 镜像 `'active'`）
  收敛到 `@velaros-ai/core` 的 `DEFAULT_ACTIVE_BRANCH_ID`（= `'main'`，与落盘前缀 `main-<createdAt>` 兼容）+ `branchTimelineKey`；
  StateStore / 镜像 / 读装配器一律派生（renderer 层因 `en flight` 未改，其内联 `'main'` 已与本常量同值，收敛为待办）。
- **跨实例重启验证（阶段 D）**：`bun tools/session-ledger-lab/run.mjs restart` 真文件驱动——进程 A 镜像 60 条 → 关 → 进程 B
  重开同快照零重复追加、mid-run 半成品终态演化不丢工具结果、分页乱序盲区不追加、crash residue 截回、sidecar 缺失迁移、
  `ftruncate` 多字节尾行字节级修复。既有 `verify` 95/95 + `reconcile` + `readpath` 全绿。
