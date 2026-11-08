# 会话与 folder 的持久化

产品转录（会话、folder、消息载荷、流恢复日志）只以主进程写下的磁盘文件为准；renderer 的聊天 store 与 Chromium 存储都不是权威。模型上下文由 Platform 自己保存和恢复，`ConversationSessionStore` 只把产品会话映射到当前数据根的 `storage/platform/<会话 id 哈希>`，Desktop 每轮只提交当前用户输入。开发版的这份目录也在项目 `.velaros/data` 内；不回退或迁移旧 AppData 命名空间。

## 盘上布局

路径由 `src/main/infrastructure/storage/StoragePathService.ts` 计算，目录名常量在 `src/shared/constants/storage.ts` 的 `StoragePaths`。

```text
storage/chat/
  folders.json                      folder 注册表（ChatFolderRegistryStore）
  sessions/<成员身份 SHA-256>/      规范会话 id 的完整哈希，路径清洗及大小写不会合并不同身份
    archive/                        产品私有存档区，在任何执行根之外
      manifest.json                 会话元数据 + 时间线与分片索引（ChatStateStore）
      messages/<hashJson(时间线键)>/00000000.json … 消息分片，每片 64 条
      worker-threads-v1.json        子 Agent 线程摘要；worker-thread-details/ 每线程一份详情，按需读
      payloads/                     大字段（ChatPayloadStore）
      stream-recovery-v1.jsonl      流恢复日志（StreamRecoveryStore）
      run-change-indexes/           旧版影子 git index 缓存；当前改动卡读取受控事务追踪，不再写入此目录
      run-change-repositories/      普通项目目录的私有 Git 对象库，不在项目中创建 .git
    workspace/                      system 会话的执行根（WorkspaceRootService）
  execution-spans/                  旧版执行账本，现在只剩删除与孤儿清理
```

每个会话只有一条线性时间线，键是 `branch:<activeBranchId>`（`branchTimelineKey`，缺省分支 `main`）；保存边界校验整份快照，重复、缺失或不属于当前主线的时间线直接拒绝，不裁剪成另一份可覆盖历史的输入。主进程逐条校验稳定消息外框，产品块与扩展字段保持不透明且原样保存；renderer 在产品恢复边界校验八类当前消息块的展示字段，能力私有参数和结果仍由能力解释。主消息或 worker 消息损坏时拒绝该次恢复，不过滤成可覆盖原件的空数组。

成员目录以去掉首尾空白后的会话身份计算完整 SHA-256，盘内仍保留原会话身份供索引和恢复使用。当前数据代际为 3，旧清洗目录不回退读取或迁移；不同代际由启动守卫拒绝，需使用新的数据根重新开始。

子 Agent 摘要同时保存执行卡的 `threadId`、稳定身份 `agentId` 和展示名称 `agentName`。同一 Agent 续跑会新增执行卡，但沿用名称；不同 Agent 在成员会话内分配不重复的名称，恢复和重放不重新抽取。稳定身份为必填，不从执行卡编号中推测；摘要与按需详情使用同一解析入口。任务标题和模型显示独立于身份名称。当前工作线程只保存有生产者的身份、锚点、阶段、活动、消息与时间字段；不再保存退役的调度编号、输入项或按分派消息猜测出来的占位线程。界面的展开与选择直接以真实线程为目标。

主进程校验子线程稳定外框和唯一身份，执行消息保持不透明。详情只按当前摘要索引的线程读取，不扫描详情目录拼回额外线程，也不拿摘要冒充完整详情。索引或被引用的详情损坏、缺失或身份不符时拒绝保存，保留盘面；索引与详情均未建立才表示空存储。摘要中的空消息表示尚未加载，后续摘要保存仍保留已落盘的执行正文。

通知只接受当前合同：脚本必须声明 `kind` 与 `durationMs`，子 Agent 必须声明稳定身份、阶段与活动快照。状态与种类只接受字符串，不隐式转换外来 JSON。子任务界面使用单次正向投影的消息与线程，不将 UI 数据还原后再次投影；资料名称等展示字段由此保持完整。

成员的 `space` 必须是当前描述注册表已登记的身份。恢复先校验该字段，退役身份（如 `engine`）、缺失值与未知身份均拒绝；不会映射成其他空间或改写输入记录。

## folder 注册表

- `folders.json`（schema v1）是 folder 的唯一真值：`title`、`titleManuallyEdited`、`isPinned`、`sidebarOrder`、`archivedAt`、`archivedMembers`、`createdAt`、`updatedAt`、`memberSessionIds`、`activeMemberSessionId`，外加顶层 `activeFolderId`。成员的 manifest 不复制这些字段，folder 的改动只重写注册表。
- 保存时校验同一成员只属于一个 folder，违反就拒写并提示用户修复文件；没有成员的 folder 不落盘。只有文件缺失才表示没有注册表，JSON 损坏或顶层格式无效沿错误上报；带旧形状字段（`kind`、`surfaceScope`）的条目拒绝，不做文件迁移。
- 首屏会话由 `loadActiveMemberSessionId()` 给出：只预读 `activeFolderId` 指向的未归档 folder 中明确选中的可见成员；没有有效选择时保留欢迎页，不按顺序或更新时间改选其他对话。
- 成员复用和未绑定项目的首次绑定只检查可见成员。已归档 folder 不隐式打开，已归档成员也不因相同空间或目录而被绑定、改名或恢复，恢复须走明确入口。folder 的置顶与排序只保存在注册表，不再复制到成员状态。

### 归档的两条轴

- `archivedAt`（整条对话归档）与 `archivedMembers`（对话里单个工作区归档）正交：`archiveFolderInChatState` / `unarchiveFolderInChatState` 只写前者，`archiveFolderMemberInChatState` / `unarchiveFolderMemberInChatState` 只写后者（`src/renderer/src/hooks/chat/state/session/chatFolderState.ts`），归档也不清 `isPinned`。理由：任何一侧顺手改写另一侧，「归档→恢复」就成了有损往返，整条对话再也不能作为整体恢复。
- 唯一同时写两格的是 `restoreSingleMemberFromArchivedFolderInChatState`：在整条已归档的对话里只恢复一个工作区——folder 解除归档，其余成员各补一条成员归档（时间沿用 folder 原来的 `archivedAt`）；调用前界面要向用户讲明代价。
- 回归测试：`tests/src/renderer/hooks/chat/chatWorkspaceArchiveState.test.ts`。

## 消息载荷

输入草稿与排队项保存 `features: [{id, generation, grants}]`，版本和授权属于提交时快照。恢复只读取当前 `features` 字段。目录刷新或升级不会替换已有队列的代次。

- `ChatPayloadStore` 独占 `archive/payloads/`，文件名是 `sha256(键).json`：`messages/user/` 与 `messages/assistant/` 存消息的 `serialized`（键 messageId），`tools/` 存工具结果。损坏 JSON、错误格式和不可读文件沿存储错误上报，不当作空载荷跳过。
- 卸载哪些字段由 renderer 的 `chatSessionWorkspacePayloads.ts` 决定：assistant 消息的 `serialized` 一律卸载；user 消息有附件、有图片、或 `serialized` 与明文不同时才卸载。消息上以 `serializedStoredExternally` / `resultStoredExternally` 标记。
- 保存直接以本次完整快照的键集回收不再引用的 blob，全空就删掉整个 `payloads/`。renderer 只为载荷已水合的会话写载荷（`buildPersistableSessionWorkspacePayloads` 跳过 `sessionNeedsWorkspacePayloadHydration` 的会话）。主进程不再读取旧快照、扫描嵌套引用或合并旧执行栈内部载荷；同步换代与异步准备仍共享会话写入队列。
- 完整载荷快照在进入写队列前整体校验，坏条目、错位角色或缺失分区直接拒绝，不能先过滤成空包再清理文件。发送、引导和落盘共用协议定义旁的当前消息守卫；图片、工具调用及可选来源字段不再各读一套宽松形状。真正的空三表仍表示清空载荷，合法输入的产品扩展字段保持原样。

## 写路径

### renderer：唯一写盘路径

`src/renderer/src/hooks/chat/runtime/hooks/useChatPersistence.ts` 订阅 zustand store（不写在 React effect 里），四个时机各自判定、不能合并：

1. 结构变化即时写：`planImmediateChatSessionPersistence` 的指纹，覆盖时间线条数与末条消息、分页、运行与等待交互状态、标题 / 置顶 / 空间 / 根目录等工作区字段、会话选择的供应商与模型、下一步建议缓存与请求快照。这些变更无法重建，等到流结束才写，重载或重启就丢了。显式选择的供应商与模型按成员会话保存，即使等于当前全局默认值也保留具体选择；仅未选择的会话沿用默认值。
2. 流式下降沿（`isStreaming` 由真变假）：写会话，并刷新载荷。已停止流式展示的会话若补回正文或改动卡，投影游标前进也会触发保存，把补回内容和新游标一起落盘。
3. folder 注册表指纹（`activeFolderId` 与 folders 元数据）变化：整表重写。
4. 卸载时异步写全部；`beforeunload` 必须同步写（`saveSessionToDiskSync` / `saveFolderRegistryToDiskSync` / `persistChatSessionWorkspacePayloadsSync`），渲染进程马上销毁，异步 IPC 送不到。

- 用订阅而不是 effect：流式结束要在状态变更那一刻判定；等到下一次渲染提交，会漏掉此刻没挂载的后台会话，它们的答案就不落盘。
- 关键不变量：磁盘水合完成（`diskSessionHydrated`）前只登记指纹基线、不写盘，水合后补写一次。水合前内存里只有空壳，这时写盘会把空状态盖回磁盘，清掉用户历史。
- 全量写（卸载、退出）按 folder 取成员：folder 里只要有一个成员可持久化，其余成员一起写，重启后对话结构完整。其它显式写盘点（调试 trace、思考翻译、卡片结算）走 `persistChatSessionToDiskNow`，同样过 `shouldPersistChatSessionToDisk`。
- 分页会话的保存只修补已加载的窗口，总长只增不减，时间线没有缩短的路径（对话不能回溯）。理由：renderer 手上只有尾窗，一份陈旧快照不能有权删磁盘上的历史。
- `messagePaging` 缺席才表示完整快照；显式分页即使起点为零也按窗口合并。分页索引必须为非负整数且起点不超过声明总长；非法分页或超出磁盘前缀的窗口拒绝保存，不把非法值修正成完整快照。总长可以落后于新追加的消息，不用于裁剪已有历史。
- 每份会话快照都带投影游标 `streamRecoveryCheckpoint`，供主进程回收恢复日志；流进行中还带 `streamRecoveryPendingState`（HTML 制品协议缓冲、未收口的 done/end 等），供重载后接着解析。

### 主进程

- `HistoryService` 统管写入、加载、删除与关闭；`HistoryIpc` 注册 14 条持久化通道，参数 schema 在 `src/main/adapters/ipc/HistoryRequestSchemas.ts`，请求与结果类型在 `packages/ipc/src/chatPersistenceContracts.ts`。
- 应用退出先停止会话执行与后台生产者，再关闭全部窗口并等待 `closed`；这期间历史 IPC、存储与日志保持可用，让 `beforeunload` 同步保存完成。随后 `HistoryService.close()` 排空保存触发的异步观察与恢复确认，再关闭恢复日志、应用日志，最终释放数据目录锁。
- 三个 store 各持一个 `SnapshotWriteQueue`（`src/main/infrastructure/storage/`，基于 Core 的 `createKeyedSerialQueue`）：同一会话串行、会话之间并行，注册表共用一个写入键。异步写先暂存再提交；同步写让此前已准入的异步快照作废，迟到的旧快照不会盖掉新内容。输入在准入时克隆，排队期间调用方改对象不影响已提交的请求。
- 写之前必须读懂已有的 manifest：损坏或读不了就拒绝写（`historyWriteError`），只有文件不存在才当新会话。索引的分片引用必须连续、完整且与主线一致；分页合并还必须读到所有被引用的分片，并核对当前版本、身份、消息外框、区间与内容哈希。缺片或坏片沿读取错误上报，不作为空消息参与合并。理由：分页合并要以盘上完整时间线为底，读不懂还写等于丢历史。
- 每层先比指纹再落笔：manifest 内容指纹不变就不写；分片按内容哈希跳过未变的，删掉不再引用的时间线目录；子 Agent 摘要与详情分别比较；载荷逐个比内容。单个 JSON 文件原子写（`@velaros-ai/core/utils/FilePersistence`）；一次保存涉及的多个文件在同一个同步提交段里依次改名发布（`SnapshotWriteBatch`），只保证进程内顺序，不是断电事务。
- 防误删：磁盘已有消息、而本次所有时间线都为空时忽略这次保存（`shouldIgnoreDestructiveEmptySave`）。
- 会话快照提交成功后，先通知观察者（`SessionInspectionService`：hook 的会话索引与使用统计），再按快照里的游标确认恢复日志，日志随之裁剪。理由：只有权威快照已落盘，恢复日志里对应的那一段才可以丢。

## 读路径

1. `useChatDiskHydrate.ts` 先读注册表，再 `loadStartupSessionState()` 按注册表给的活跃成员 id 直读那一份 manifest（PERF GUARD：不许为定位它去扫全部成员目录，数百份会话时首屏会卡数秒），然后 `loadAllSessions()` 在后台读全部（`Promise.allSettled`，单份坏只记错），最后翻起 `diskSessionHydrated`。
2. 每个会话只带活跃时间线的尾窗：不超过 80 条全量，否则尾部 60 条加 `messagePaging`；向上翻页走 `loadOlderMessages`，对齐到用户消息边界，不把一轮对话从中间切开。
3. `restoreSessionFromDisk()` 校验当前空间、消息语义与展示块，保留同一次运行已确认的终态；清掉流式临时态并将 `isStreaming` 置假，未被协议接纳的正文预览丢弃。没有确认终态的在途执行按中断恢复，等待交互仍保留自己的恢复屏障，并与主进程核对待处理请求。退役块不转换为当前块。封存请求使用直播与读盘共用的当前守卫，最多 24 项，摘要长度有界，外层身份和轮次必须与请求匹配；坏项不静默过滤。
4. 载荷按需水合：`sessionNeedsWorkspacePayloadHydration()` 判定 → `Chat_LoadSessionWorkspacePayloads` → `applyWorkspacePayloadSnapshotToSession()` 回填；发送前 `ensureSessionWorkspacePayloadsHydrated` 再兜一次，保证历史轮次能序列化。
5. 水合后 `useChatStreamSnapshotRecovery` 按各会话的投影游标向主进程取恢复日志（`Chat_GetStreamSnapshots`）回放，renderer 重载不丢在途输出。

## 删除

- `HistoryService.deleteSession` 立即拒收该会话的新写入，先停掉会话（`ConversationRuntime.deleteSession`：取消运行、强杀它的后台任务、删 Platform 会话目录），再封闭会话状态与载荷两个 store、排空在途操作、关闭恢复日志，最后删成员目录和旧执行账本（`execution-spans/<id>.jsonl`、`<id>.prompts.jsonl`）。任何一项关闭失败都保留盘面并报错，便于重试；删掉的会话 id 在本进程内不会被迟到写入重建。
- 启动时 `purgeOrphanSidePartitions()` 清掉成员目录已不存在的旧账本。判据是成员目录在不在，不是有没有 manifest：刚建、还没保存过的会话没有 manifest。`sessions/` 读不动就整体跳过。回归测试：`tests/src/main/storage/SessionSidePartitionDeletion.test.ts`。

## 搜索

`SessionSearchService` 顺序读每个会话的完整活跃时间线建索引（只留文本与定位），命中下标是完整时间线里的下标，不是启动尾窗里的。缓存按会话与注册表的写入代次失效，同一代次最多复用 5 秒；结果最多 50 个会话、每个 3 条命中。

`localStorage` 只留界面提示与工作区视图状态这类非权威数据（如 `velaros-desktop.chat.session-workspaces.v1`），不存会话。存储层的回归测试集中在 `tests/src/main/storage/`。
