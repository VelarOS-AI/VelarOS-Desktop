# 会话与文件夹的持久化

会话元数据保存可选 `personId`、可选 `folderId`、自身 `archivedAt` 和 `titleManuallyEdited`。基础会话与人员会话共用产品历史；空占位只存在于内存，不进入保存列表。人员由 PeopleStore 独立保存，文件夹与会话不拥有人员或记忆。

产品历史以主进程写下的磁盘文件为准，renderer store 与 Chromium 存储只承载展示和交互。选择人员不会复制聊天账本，私有执行上下文由独立 `contextId` 隔离，模型上下文由 Platform 保存和恢复。Desktop 每轮只提交当前用户输入。

本机聊天历史、文件夹和会话目录不按账号分区。人员与记忆另按账号保存；执行状态中的 `accountHash` 和当前授权租约仍参与继续运行及私有上下文读取的校验。不能从历史列表可见推导另一账号有权继续原执行。

## 盘上布局

路径由 `src/main/infrastructure/storage/StoragePathService.ts` 计算，目录名常量在 `src/shared/constants/storage.ts` 的 `StoragePaths`。

```text
storage/chat/
  folders.json                      文件夹注册表 v3，含全局 activeSessionId
  sessions/<完整会话身份 SHA-256>/
    resources.json                  Main 项目绑定 v1：projectRoots、activeProjectRoot
    archive/
      manifest.json                 聊天快照的唯一可变根：元数据及不可变对象引用
      messages/<时间线键 hash>/<内容 hash>.json  消息分片，每片 64 条
      worker-thread-details/<内容 hash>.json   按需读取的子线程正文
      payloads/<内容 hash>.json     消息 serialized 字符串
      stream-recovery-v1.jsonl      可靠流恢复日志
    workspace/                      会话固定的基础执行目录
storage/platform/<会话身份 SHA-256 前 32 位>/
  conversation.json                 产品执行元数据 v2：accountHash、固定目录、上下文清单
  contexts/<contextId>/
    context.sqlite                  该上下文的 Platform 状态
  resources/                        换人后仍共享的产品执行资源
```

每个会话只有一条线性时间线，键是 `branch:<activeBranchId>`（`branchTimelineKey`，缺省分支 `main`）；保存边界校验整份快照，重复、缺失或不属于当前主线的时间线直接拒绝，不裁剪成另一份可覆盖历史的输入。主进程逐条校验稳定消息外框，产品块与扩展字段保持不透明且原样保存；renderer 在产品恢复边界校验八类当前消息块的展示字段，能力私有参数和结果仍由能力解释。主消息或 worker 消息损坏时拒绝该次恢复，不过滤成可覆盖原件的空数组。

会话目录以去掉首尾空白后的会话身份计算完整 SHA-256，盘内仍保留原会话身份供索引和恢复使用。当前数据代际为 7，会话快照、manifest、分片、子线程详情与载荷均为 v2；folder 注册表和流恢复日志保留各自格式。请求审计只接受有界元数据与真实已发布帧引用。不同代际由启动守卫拒绝，需使用新的数据根重新开始；不迁移或回读旧格式。

子 Agent 摘要同时保存执行卡的 `threadId`、稳定身份 `agentId` 和展示名称 `agentName`。同一 Agent 续跑会新增执行卡，但沿用名称；不同 Agent 在成员会话内分配不重复的名称，恢复和重放不重新抽取。稳定身份为必填，不从执行卡编号中推测；摘要与按需详情使用同一解析入口。任务标题和模型显示独立于身份名称。当前工作线程只保存有生产者的身份、锚点、阶段、活动、消息与时间字段；不再保存退役的调度编号、输入项或按分派消息猜测出来的占位线程。界面的展开与选择直接以真实线程为目标。

主进程校验子线程稳定外框和唯一身份，执行消息保持不透明。摘要和详情引用由 manifest 独占，详情只按当前引用读取，不扫描目录拼回额外线程，也不拿摘要冒充完整详情。被引用对象损坏、缺失或身份不符时明确失败，保留盘面。摘要中的空消息表示尚未加载，后续摘要保存仍保留已落盘的正文及其载荷引用。

通知只接受当前合同：脚本必须声明 `kind` 与 `durationMs`，子 Agent 必须声明稳定身份、阶段与活动快照。状态与种类只接受字符串，不隐式转换外来 JSON。子任务界面使用单次正向投影的消息与线程，不将 UI 数据还原后再次投影；资料名称等展示字段由此保持完整。

产品会话不保存工作区类型或项目目录副本。项目绑定由 `ConversationResourceStore` 单独持久化；设置活动项目不改变执行根。文件缺失表示尚未绑定项目；损坏或格式不符时保留原件，项目展示和绑定操作报告错误。固定执行目录不读取项目绑定，本轮绑定读取失败只记录错误并跳过项目上下文与改动采集。

## 文件夹注册表与选择

`folders.json` 当前格式为 v3，由 `@velaros/ipc` 的 `ChatFolderRegistryVersion` 统一定义，渲染序列化、IPC 参数校验和 Main 读取共同使用。顶层保存 `activeSessionId: string | null`、`folders` 与 `updatedAt`。每个文件夹保存 `id`、`title`、`isPinned`、`sidebarOrder`、`archivedAt`、创建和更新时间，以及 `memberSessionIds`。它只组织真实会话，不保存资源类型、执行身份或组内活动成员指针；空文件夹也可保存。

会话 manifest 保存自己的标题、`titleManuallyEdited`、`archivedAt` 与可空 `folderId`。根层会话不需要虚拟文件夹；会话移动只调整组织归属。保存注册表时拒绝同一会话属于多个文件夹，文件夹变更只重写注册表。只有文件缺失才表示没有注册表，顶层 JSON 或版本无效沿错误上报，不做迁移。

启动直接读取全局选中的真实会话 ID，再核对该会话及文件夹的归档可见性；没有有效选择时保留欢迎页，不选择另一会话。Hook 也只接受真实会话 ID，不通过文件夹寻找隐式目标。

### 会话与文件夹归档

文件夹和会话分别保存 `archivedAt`。归档文件夹不批量改写其中会话的归档状态，归档会话也不改写文件夹；置顶信息继续保留。恢复整个文件夹后，各会话沿用原来的自身状态。

从已归档文件夹单独恢复一个会话时，将它移到根层并清除自身归档状态，原文件夹和其他会话保持原状。相关操作位于 `chatFolderState.ts`，不再维护文件夹内的另一份成员归档表。

## 私有执行上下文与调试

`ConversationSessionStore` 在当前数据根的 `storage/platform/` 保存执行元数据，不读取旧 AppData 命名空间。`conversation.json` 固定产品会话、账号和基础执行目录，当前人员及依赖配置确定使用哪个 `contextId`。

连续使用同一人员和执行依赖时复用当前上下文。更换人员或依赖创建新上下文，通过 `ConversationHandoffService` 分页读取可见聊天正文和产物资料完成交接；旧思考、工具结果、笔记和其他人员记忆不进入交接。切回先前人员也创建新上下文。产品历史、项目绑定和执行资源继续归产品会话持有。

历史调试请求可明确携带 `contextId`，返回上下文目录及实际读取的上下文身份。增量游标为 `{contextId, sequence}`，主进程只在上下文相同的情况下采用序号。切换上下文重新读取，详情和分支查询保持同一上下文，读取历史不会改变当前执行上下文。私有读取仍验证上下文属于该产品会话和当前授权账号。

## 消息载荷

输入草稿与排队项在 `features` 中保存所选能力的身份与安装代次。目录刷新或升级不会替换已有队列的代次；人员默认引用在执行装配时解析并合并，不将默认引用当作工具权限表。

- 产品边界 `DesktopChatPersistenceAdapter.ts` 一次处理主线与已加载的子线程消息，把 `serialized` 收入必填的 `payloads: Record<messageId, JSON字符串>`。同一身份的字节与缺席状态必须一致；合法的 `constructor`、`__proto__` 身份按 own key 往返，不改变身份规则。工具结果和生成文件仍在其真实产品记录中。
- Main 不解释产品 JSON 字符串，只生成 `{version: 2, payload}` 对象并以完整 JSON 字节的 SHA-256 寻址，信封只在磁盘中携带私有 `payloadRef`。`MessagePayloadFiles` 只负责对象 IO，没有独立保存通道、快照、队列或清理权。
- 初读、翻页和子线程详情在同一会话读域内复制消息及对应载荷，响应必带 map，合法空值为 `{}`；私有引用不出 Main。renderer 每次响应只解码一次整表，使用现有消息守卫，缺 map、坏值或多余键整体拒绝。所有 entry 完整恢复、交互对账且当前加载仍有效后，才发布草稿与排队项。
- 回收以成功发布的完整引用图为准，包含未加载的历史前缀与子线程内部载荷。旧读取或异步准备尚未释放时保留对象；回收前再次核对磁盘 manifest 的完整字节身份。回收失败只记诊断、保留对象，不改写已确认的保存结果。

## 写路径

### renderer：唯一写盘路径

`src/renderer/src/hooks/chat/runtime/hooks/useChatPersistence.ts` 订阅 zustand store（不写在 React effect 里），四个时机各自判定、不能合并：

1. 结构变化即时写：`planImmediateChatSessionPersistence` 的指纹，覆盖时间线条数与末条消息、分页、运行与等待交互状态、人员 / 文件夹归属 / 标题 / 置顶 / 归档等会话字段、会话选择的供应商与模型、下一步建议缓存与请求快照。这些变更无法重建，等到流结束才写，重载或重启就丢了。显式选择的供应商与模型按成员会话保存，即使等于当前全局默认值也保留具体选择；仅未选择的会话沿用默认值。
2. 流式下降沿（`isStreaming` 由真变假）：交付统一会话快照。已停止流式展示的会话若补回正文或改动卡，投影游标前进也会触发保存，把补回内容和新游标一起落盘。
3. folder 注册表指纹（`activeSessionId` 与 folders 元数据）变化：整表重写。
4. 卸载时异步写全部；`beforeunload` 同步尝试保存（`saveSessionToDiskSync` / `saveFolderRegistryToDiskSync`），渲染进程销毁后异步 IPC 无法保证交付。流式刷新、每个会话和注册表分别尝试；失败记录具体原因并保留此前成功提交的快照，不阻止关闭，也不等待未读完的附件。

- 用订阅而不是 effect：流式结束要在状态变更那一刻判定；等到下一次渲染提交，会漏掉此刻没挂载的后台会话，它们的答案就不落盘。
- 新建、选择人员、归档和删除确认直接更新产品状态，由同一订阅保存，不额外同步写盘作为交互准入。发送前仍等待当前会话的快照提交，为私有上下文交接提供完整历史。附件保存只等待当前草稿与队列实际引用的文件，不等待其他会话的附件。
- 关键不变量：磁盘水合完成（`diskSessionHydrated`）前只登记指纹基线、不写盘，水合后补写一次。水合前内存里只有空壳，这时写盘会把空状态盖回磁盘，清掉用户历史。
- 全量写（卸载、退出）遍历全部实际会话，包含根层会话和空会话；占位不进入该列表。其它显式写盘点（调试 trace、思考翻译、卡片结算）走 `persistChatSessionToDiskNow`，同样过 `shouldPersistChatSessionToDisk`。
- 分页会话的保存只修补已加载的窗口，总长只增不减，时间线没有缩短的路径（对话不能回溯）。理由：renderer 手上只有尾窗，一份陈旧快照不能有权删磁盘上的历史。
- `timeline.messagePaging` 必填，`null` 表示完整快照；显式分页即使起点为零也按窗口合并。分页索引必须为非负整数且起点不超过声明总长；非法分页或超出磁盘前缀的窗口拒绝保存，不把非法值修正成完整快照。总长可以落后于新追加的消息，不用于裁剪已有历史。
- 每份会话快照都带投影游标 `streamRecoveryCheckpoint`，供主进程回收恢复日志；流进行中还带 `streamRecoveryPendingState`，保存尚未配齐的 done/end 收尾信号，供重载后继续收束。

### 主进程

- `HistoryService` 统管写入、加载、删除与关闭；`HistoryIpc` 注册当前持久化通道，参数 schema 在 `src/main/adapters/ipc/HistoryRequestSchemas.ts`，请求与结果类型在 `packages/ipc/src/chatPersistenceContracts.ts`。会话保存只接受 `{version: 2, session, timeline, workerThreads, payloads}`。
- 应用退出先请求主窗口保存并关闭，等待 `closed`；这期间历史 IPC、存储与日志保持可用。保存失败或渲染页面取消卸载不取消用户退出。随后停止会话执行与后台生产者，`HistoryService.close()` 排空保存触发的异步观察与恢复确认，再关闭恢复日志、应用日志，最终释放数据目录锁。
- `ChatStateStore` 持有会话唯一的 `SnapshotWriteQueue`（`src/main/infrastructure/storage/`，基于 Core 的 `createKeyedSerialQueue`），统一保护会话读取、准备、发布和回收；注册表独立持有自己的队列。会话之间并行，同一会话异步操作串行。输入在准入时克隆，同步保存使先前已准入的异步快照失效；迟到准备只能留下未引用对象，不能发布旧根。
- 写之前必须读懂已有的 manifest：损坏或读不了就拒绝写（`historyWriteError`），只有文件不存在才当新会话。索引的分片引用必须连续、完整且与主线一致；分页合并还必须读到所有被引用的分片，并核对当前版本、身份、消息外框、区间与内容哈希。缺片或坏片沿读取错误上报，不作为空消息参与合并。理由：分页合并要以盘上完整时间线为底，读不懂还写等于丢历史。
- 先准备全部不可变载荷、分片和详情，再发布唯一 manifest。对象已存在时核对实际完整字节，不能覆盖坏 hash 对象；普通保存使用 Core 异步一次写原语，退出保存使用同步原语。`SnapshotWriteBatch` 的最终同步段只发布小根并完成实际文件屏障；内容未变也须核对和刷新现有根后才确认恢复日志。Windows 沿用 Core 不刷新目录的实际限制，不能据此承诺物理断电事务。
- manifest 改名完成后，屏障仍可能失败：此时新根可能已可见，但该次调用明确失败且不确认恢复日志，不伪称回滚。回收依赖实际根身份，任何不一致或读取失败均保留对象，等后续成功保存重新计算。
- 防误删：磁盘已有消息、而本次所有时间线都为空时忽略这次保存（`shouldIgnoreDestructiveEmptySave`）。
- 会话快照提交成功后，先通知观察者（`SessionInspectionService`：hook 的会话索引与使用统计），再按快照里的游标确认恢复日志，日志随之裁剪。理由：只有权威快照已落盘，恢复日志里对应的那一段才可以丢。

## 读路径

1. `useChatDiskHydrate.ts` 先读注册表，再 `loadStartupSessionState()` 按注册表给的活跃会话 id 直读那一份 manifest（PERF GUARD：不许为定位它去扫全部会话目录，数百份会话时首屏会卡数秒），然后 `loadAllSessions()` 在后台读全部。全部已开始读取均结算后聚合失败，损坏不得冒充已成功恢复的子集；成功后才翻起 `diskSessionHydrated`。
2. 每个会话只带活跃时间线的尾窗：不超过 80 条全量，否则尾部 60 条加 `messagePaging`；向上翻页走 `loadOlderMessages`，对齐到用户消息边界，不把一轮对话从中间切开。
3. `restoreSessionFromDisk()` 校验人员与文件夹身份、归档和标题状态、消息语义与展示块，保留同一次运行已确认的终态；清掉流式临时态并将 `isStreaming` 置假，未被协议接纳的正文预览丢弃。没有确认终态的在途执行按中断恢复，等待交互仍保留自己的恢复屏障，并与主进程核对待处理请求。退役块不转换为当前块。请求元数据使用直播与读盘共用的当前守卫，最多 24 项；模型名和计量依据按 Platform 公开上限有界并保留截断标志，输入计量与消息/工具数量须有效，外层身份和轮次必须与请求匹配。旧正文摘要、额外正文载荷和坏项明确拒绝，不转换或静默过滤。
4. 载荷随初读、翻页及子线程详情一次交付，不另行水合或在发送前补读。子线程详情缓存归当前已提交的 session scope，同一 session 可复用已读线程；跨成员同 threadId 不复用旧正文，live 正文优先。真实缺席为 `workerThread: null` 与空 map，存储或解码错误明确显示失败。
5. 水合后 `useChatStreamSnapshotRecovery` 按各会话的投影游标向主进程取恢复日志（`Chat_GetStreamSnapshots`）回放，renderer 重载不丢在途输出。

## 本轮改动记录

消息的 `runChanges.projects` 按本轮开始时绑定的项目分组。`observed` 保存运行前文件基线与最终快照之间的净变化，`controlled` 保存本轮主任务和子任务的独立事务证据；二者分开展示，不重复叠加计数。Git 原有脏路径作为标记保存，未变化的旧脏文件不计入净变化。

文件基线在执行前由 worker 读取，最终快照在释放本轮执行权前完成，后续补丁整理不读取下一轮文件。清单、文本与补丁有界，二进制或不可计算的行数显示未知，扫描不完整时保留缺口。取消运行跳过改动卡采集。

后台结果经 `conversation-run-changes` notice 按原 `runId` 补入产品消息并进入恢复日志。已结束会话的投影游标推进会触发保存，使补回的改动卡与游标一起落盘。删除会话和退出应用拥有取消、排空及释放采集 worker 的责任。

## 删除

- `HistoryService.deleteSession` 立即拒收该会话的新写入。`ConversationRuntime.deleteSession` 取消运行并排空后台采集，等待后台任务真实退出且清理完整后删除 Platform 会话目录；unknown 或清理未完成时明确失败并保留该目录，任务观察继续生效，允许后续重试。
- 随后封闭统一会话读写域、排空在途操作、关闭恢复日志，完成后删除成员目录。停止准入不等于已经删除；只有实际删除成功后才能交付缺席。失败会向调用方报告，已经完成的清理不自动回滚，删除可以重试；迟到写入不能重建成员目录。
- 删除失败释放服务层操作状态，目录只在成功删除后移除会话。停止执行及读取运行状态核验会话账号，不依赖人员资料可读。排空等待已经接受的操作结算，不重复抛出已交付的保存失败。

## 搜索

`SessionSearchService` 顺序读每个会话的完整活跃时间线建索引（只留文本与定位），命中下标是完整时间线里的下标，不是启动尾窗里的。缓存按会话与注册表的写入代次失效，同一代次最多复用 5 秒；结果最多 50 个会话、每个 3 条命中。

`localStorage` 只保留界面提示与非权威偏好，不保存聊天历史或项目绑定。存储层的回归测试集中在 `tests/src/main/storage/`。
