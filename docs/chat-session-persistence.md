# 聊天会话持久化手册

> 本文描述 **renderer 可见的** 聊天状态如何落盘与恢复；工具结果压缩策略仍见 [tool-result-compaction.md](./tool-result-compaction.md)。  
> 前端日常命令与目录规范见 [frontend-development.md](./frontend-development.md)，发布基线与迁移规则见
> [storage-schema.md](./storage-schema.md)。
>
> 产品历史、注册表与写入回执于 **2026-09-23** 按代码校对，事实来源：
> `src/main/platform/application/services/HistoryService.ts`、
> `src/main/platform/application/state/{ChatStateStore,ChatFolderRegistryStore,ChatPayloadStore}.ts`、
> `src/main/platform/infrastructure/storage/StoragePathService.ts`、
> `src/renderer/src/hooks/chat/runtime/hooks/useChatPersistence.ts`。
>
> 包位置提醒：`@velaros-ai/core`、`@velaros-ai/agent` 住 **VelarOS-Platform 单仓**
> （`../VelarOS-Platform/packages/{core,agent}`）；下文 `packages/**` 路径指该仓内结构，
> `src/**` 指本仓 Desktop 产品源码。

## 写入与退出回执

`HistoryService` 管理历史写入、加载、删除及关闭，`HistoryIpc` 持有 14 个对应通道。同步与异步保存均固定准入快照，提交回执成功后通知 Hook、统计、记忆观察者，再确认该快照对应的恢复位置。普通观察失败只记录诊断；恢复确认与关闭失败纳入正式回执。

应用停止执行生产者后调用 `HistoryService.close()`，立即封闭该服务的新操作，并等待已接受的读写与观察。恢复日志 flush 和各观察者 close 全部尝试并结算后再汇报错误。记忆采集适配归 Memory Mod，路径与底层写队列由产品存储持有。

## 完整历史搜索

`platform/application/services/SessionSearchService.ts` 顺序读取每个会话的完整活跃时间线，缓存仅保存文本与定位信息。消息下标相对于完整时间线；启动展示仍按原有尾窗读取。文件夹注册表提供当前标题与归属。

历史和文件夹的同步、异步写入完成后更新代次；查询发现代次变化会重新读取，在途旧读取无法发布为当前缓存。删除开始和结束都使缓存失效。同一代次共享在途读取，缓存最多复用 5 秒以观察外部文件修改。结果上限为 50 个会话，每个会话最多 3 条消息。

搜索及分页、文件夹、worker 明细、消息载荷读取由 `history/ipc.ts` 注册。请求和结果由 `@velaros/ipc` 的 `chatPersistenceContracts.ts` 定义，renderer 使用同一合同及产品词项规则。

## 盘上布局：三分区与 folders.json 注册表

**主进程磁盘是唯一权威**，Chromium 存储不承担整份会话列表。布局（`storagePathService`，
`src/main/platform/infrastructure/storage/StoragePathService.ts`；目录名常量在
`src/shared/constants/storage.ts` 的 `StoragePaths`）：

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
    workspace/                       ← ② system 空间执行根（模型可见 scratch）
    browser/<site>/                  ← ③ 浏览器空间每站点一个 workspace
  execution-spans/<sessionId>.jsonl  ← 执行观测旁账本 + <sessionId>.prompts.jsonl
```

### folder 与 member session 的关系

`folders.json`（`ChatFolderRegistryStore.ts`，schema v1）是 folder 的唯一落盘真值：`title` /
`titleManuallyEdited` / `isPinned` / `sidebarOrder` / `archivedAt` / `archivedMembers` /
`memberExecutionBindings` / `memberSessionIds` / `activeMemberSessionId`，加顶层 `activeFolderId`。
成员会话的 `manifest.json` 只保存会话内容与元数据；folder 改动只重写注册表。
展示读取遇到文件缺失或损坏时返回 `null`；不可读和解析错误会报告诊断。执行路由与保存使用严格读取，
权威注册表不可读、损坏或包含非法绑定时拒绝继续，防止误派到其他执行体或覆盖原文件。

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

空间的运行启用门（`SpaceDescriptor.runtimeGate`，如「开发引擎」开关）是**可用性门**，fail 方向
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

`ChatStateStore.deleteSession` 先封闭该会话的快照写入，等待在途准备和暂存清理，再删除整个成员容器与
组合根注入的旁分区文件：`execution-spans/<id>.jsonl` 和
`<id>.prompts.jsonl`。所有删除项均结算后才返回；单项失败时继续完成其余项并聚合报告错误。
读取路径只定位文件，删除后的历史查询不会重建成员目录；迟到写入仍被已封闭的队列拒绝。

删除由 `HistoryService.deleteSession` 协调：先停止执行并封闭历史与载荷写入，等待已提交快照的恢复确认；再关闭恢复日志与执行诊断观察者，最后移除成员及旁分区文件。所有关闭项结算后才报告失败，关闭失败时保留盘面供重试。

存量孤儿（删除中途崩溃的残骸）由启动期
`ChatStateStore.purgeOrphanSidePartitions()` 收敛：判据是**成员目录在不在**，不是「有没有 manifest」
（新建、尚未保存过快照的会话没有 manifest，拿它当判据会误删活会话的诊断文件）；`sessions/` 读不动时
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
`src/renderer/src/hooks/chat/state/session/chatSessionWorkspacePayloads.ts` 决定，
盘上形状由 `@velaros/ipc` 的持久化合同与 `platform/domain/rules/HistoryPayloads.ts` 定义。

## 写路径：写队列、并发写序与落盘时机

### renderer 侧：唯一写盘路径 + 四个独立时机

`src/renderer/src/hooks/chat/runtime/hooks/useChatPersistence.ts` 是 renderer 侧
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

`ChatStateStore`、`ChatPayloadStore` 和 `ChatFolderRegistryStore` 各自持有 `SnapshotWriteQueue`，
由当前 Core 的 `createKeyedSerialQueue` 串行化同资源写入。会话之间可以并行，注册表共用一个写入键。
异步写先暂存文件，提交前核对队列代次；同步写成功后使先前准入的异步快照失效，防止旧内容迟到覆盖。
读改写操作在换代后重新读取盘面并准备；错误由各自调用方接收。

历史、注册表与载荷在异步准入时克隆输入，排队期间调用方修改对象不会改变已提交的请求。历史保存必须先读懂
已有 manifest，损坏或不可读时拒绝写入；缺失的文件才按新会话处理。同步保存使用相同校验与 Core 原子写入。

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

## 模型上下文与产品转录

当前主聊天由 `ConversationRuntime` / `WorkspaceSession` 向 Platform 会话提交本次用户输入；模型上下文由
Platform 会话恢复和持有。Desktop 的 manifest、消息分片与 payload 用于产品展示、分页和交互恢复。

## 设计原则（四句话）

1. **每会话完整状态以主进程落盘的 `manifest.json` + chunks 为准**；renderer 与 Chromium 存储都不是权威。
2. **folder 结构与会话内容分表**：`folders.json` 是 folder 的唯一真值，成员 manifest 不复制它的字段。
3. **大字段走存档区 payload blob**（`archive/payloads/{messages/user,messages/assistant,tools,artifacts/widgets}`，
   由 `src/main/platform/application/state/ChatPayloadStore.ts` 独占管理），减轻内存与序列化体积；
   **隔离靠物理落点，不靠可见性规则**。
4. **原始巨型 tool `result` 不做常规持久化**，保留 `serializedResult` / `displayResult` 等待办契约。

## 执行诊断与会话删除

主聊天正文由产品历史的 manifest 与消息分片持有。执行 span 与提示词审计分别存于
`storage/chat/execution-spans/<sessionId>.jsonl` 和 `<sessionId>.prompts.jsonl`，
由 `platform/bootstrap/assembly/ConversationAssembly.ts` 装配，调试读取由
`platform/application/services/SessionDebugReader.ts` 负责。删除会话会清理这些旁分区，
同时清理执行诊断分区。

产品载荷存储位于 `platform/application/state/ChatPayloadStore.ts`，纯数据规则集中在 `platform/domain/rules/HistoryPayloads.ts`。
`platform/bootstrap/assembly/ConversationAssembly.ts` 注入路径、展示摘要和运行期载荷保留函数，后者的引用规则归 `platform/domain/rules/HistoryPayloads.ts`。
保存时固定输入和选项，读改写只允许写回原会话；文件与分区访问失败会报告存储错误，缺失文件按空处理。
显式空快照清空载荷，同步保存使较早的异步快照失效，关闭准入后的迟到写入无法重建会话。
