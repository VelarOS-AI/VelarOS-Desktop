# 会话回溯（rewind）

用户点用户消息气泡上的时钟图标 →「回到这轮之前」。这份文档是回溯的**判据与边界单源**：谁能回、
回什么、回不了的部分怎么向用户和模型交代。改回溯链路前先读这里。

落点：判据 [`chatHistoryRewind.utils.ts`](../apps/desktop/src/renderer/src/utils/chat/chatHistoryRewind.utils.ts)、
说明文本 [`chatRewindNotice.utils.ts`](../apps/desktop/src/renderer/src/utils/chat/chatRewindNotice.utils.ts)、
编排 [`useChatExecutionStopRewind.ts`](../apps/desktop/src/renderer/src/hooks/chat/runtime/hooks/useChatExecutionActions/useChatExecutionStopRewind.ts)、
状态裁剪 [`chatSessionMessageState.ts`](../apps/desktop/src/renderer/src/hooks/chat/state/session/chatSessionMessageState.ts)、
弹窗 `VelarOS-Platform/packages/ui/src/conversation/blocks/MessageBubbleActions.tsx`。

## 1. 一句话模型

**回溯只保证对话回到过去，不保证世界回到过去。** 两者对不上的时候，必须同时告诉用户（弹窗）
和模型（会话里留一条系统通知）。

## 2. 三个判据

### 2.1 移除清点 `surveyRewindRemoval`

从被移除的消息里数出：消息条数、用户轮次数、工具调用次数、去重后的工具名、去重后的
`changedFiles` 路径。**全部来自消息本身**，不查工具目录、不猜工具语义。

> 为什么不按工具分类判「有没有副作用」：协议里有 `ToolCapabilitySchema.effectKind`
> (`read|write|execute|external|destructive`)，但全仓只有一个工具真的填了它。任何基于它、或基于
> 硬编码只读工具名单的分类，都会在下一个新工具上悄悄失准，而失准的方向是**漏报**——模型拿着
> 一段被删掉的历史去改一个已经变了的工作区。

### 2.2 文件能力档 `resolveRewindFileCapability`

| 档 | 条件 | 弹窗表现 |
| --- | --- | --- |
| `out-of-scope` | 空间 binding ≠ root（系统 / 浏览器工作区） | 纯确认框，**一个字都不提文件** |
| `nothing-to-restore` | 有文件轴，但这几轮**一个工具都没跑过** | 同上——世界没被动过就不该问 |
| `no-snapshot` | 改过文件，但拿不到该时点的快照 | 确认框 + 一行「回不了」的实话，**不给假开关** |
| `restorable` | 改过文件且有快照 | 二选一（只回对话 / 同时回文件） |

`no-snapshot` 的成因：项目不是 git 仓库、快照被 80 条上限淘汰、捕获时就退化成空快照。

闸门是「跑没跑过工具」而**不是**「有没有 `changedFiles` 证据」：`changedFiles` 只有 project 内核的
编辑工具会产出，模型用 `project:run` 跑 `sed -i` / 代码生成脚本改一堆文件时一条证据都没有。拿证据
当闸门，那种场景下用户连「同时回退文件」这个选项都看不到，而快照明明就在手上。

### 2.3 保真度 `resolveRewindFidelity`

| 档 | 条件 | 留不留说明 |
| --- | --- | --- |
| `clean` | 被移除区间里**零工具调用**，且没有卷走更早的回退说明 | 不留。纯对话回退，世界没被动过 |
| `files-restored` | 文件按快照整根还原且零失败 | 留。快照之外的影响仍未撤销 |
| `diverged` | 其余一切 | 留 |

判据故意保守：宁可为「这几轮只调用过 read_file」多留一条说明，也不能让模型在错位状态下动手。

**连续回退**：被移除区间里如果带着上一次的回退说明（`removedNoticeCount > 0`），本次一律不判 `clean`
也不判 `files-restored`——那条说明本身就是「世界曾经和对话对不上」的证据，把它删掉而不接着说，
等于两次回退把错位痕迹洗干净了。新说明会显式接上一句「更早的错位记录已随本次回退一并消失」。

## 3. 弹窗按能力档分叉，不按空间硬分

会话壳（Platform ui）不认识 `WorkspaceSpaceKind`，宿主投影一份 `ConversationRewindPlan` 下去，
弹窗只按它分档渲染——与 `ConversationView.supportsProjectFiles` 同一条分层原则。

于是「系统工作区只回对话」是**结果**而不是一条硬编码分支：系统工作区没有文件轴 → `out-of-scope`
→ 弹窗不提文件。项目工作区没改过文件时同样不问，因为没什么可问的。

文件二选一用**单选**不用复选框：复选框的「不勾」会被读成「默认什么都不会发生」，而实际默认是
「文件停在未来」。两个选项都把后果写全（「同时回退文件」会覆盖你之后手动改的文件、删掉之后
新建的文件）。

预览由 `getRewindPlan(messageId)` 惰性回调在**打开弹窗那一刻**同步算出，与真正执行回溯共用同一对
纯函数，弹窗上写的和实际发生的不会分家。

## 4. 回溯说明（系统通知消息）

非 `clean` 的回溯会在截断点留下一条 `conversationKind: 'system-notice'` 的消息：

- **协议**：role 只有 user/assistant，所以它是 user role + `system-notice`。后者让分页、回卷、
  「最近一次用户诉求」、回溯按钮等一切走 `isConversationTurnInputMessage` 的判定自动排除它。
- **UI**：渲染成一条居中细线通知（`SystemNoticeMessageRow`），默认只显示一行摘要，可展开看全文。
- **模型**：blocks 里的两段文本都会被 `serializeMessages` 序列化进历史。**不做「UI 一份、模型另一份」**
  ——回溯是破坏性操作，留痕不留暗话。
- **内容**：移除了几轮/几条、跑过哪些工具、哪些文件仍是回退点之后的状态、动手前先重读文件、
  被移除轮次的工具结果仍可能被 `context:recall` 检索到。

### 为什么落在历史轴，不落 turn-context

turn-context 是**环境增量**通道：账本与 cursor 都住主进程内存，重启即换代、旧 delta 一条不回放；
delta 一次性消费、cursor 回溯时也不重置。而「对话与磁盘错位」是一个**持续到被处理为止的事实**，
必须跨重启存活。写成会话消息即天然持久化、天然去重、用户可见。

anchor 通道（会重发的稳定态事实）语义上更接近，但它会在错位被消解后继续反复陈述，变成一句
过期的假话——`BrowserCurrentPageSource` 的注释记着这个坑。一次性的、带时间点的陈述才是对的形状。

### 4.1 模型侧不是一条匿名 user 消息

模型协议只有 user/assistant 两种 role，所以通知只能以 user role 传输。但直接当普通 user 消息投递，
驻留治理的轮边界计数（`isTurnBoundary`）会把它算成一轮——默认只保护最近 2 轮的尾窗立刻变成
「通知轮 + 当前轮」，回退点之前那个真实轮次直接掉出保护、可被降级成摘要，恰好是回退之后模型最
需要看清的一段。

所以 `SerializedMessage` 带上 `conversationKind`，`toModelMessages` 把系统通知包进内部续跑那套
`<sys_note>` 信封：`isInternalFollowUpMessage` 认得它 → 不占轮边界，模型读到的也是一段明确署名
「系统」的说明，而不是一句冒充用户的话。

### 写作纪律

1. 只陈述**本条消息写下时**的事实，不写「现在文件是最新的」「无需再确认」这类会过期的断言。
2. **带上文件路径**。驻留治理按锚点密度决定要不要把一条消息摘要掉，纯自然语言最容易被判
   SUMMARIZED 整条消失；路径本身就是锚点，也正是模型最需要的信息。

## 5. 文件回退的真实边界

唯一路径是 **git 影子检查点**：每条用户消息发出前对每个 git 根做 `git add -A` + `commit-tree`，
挂在私有 ref `refs/velaros/checkpoints/<session>/<id>`；还原走 `read-tree -m -u`。

能回：已跟踪且未 ignore 的文件内容、被删文件、之后新增的文件（会被删除）。
**回不了**：`.gitignore` 覆盖的一切（node_modules / 产物 / .env / 数据库文件）、项目根之外的写入、
shell 命令的副作用（`git commit` / 包安装 / `rm`）、网络请求、浏览器操作与登录态、记忆库写入。

还原会**覆盖用户在该时点之后手动改的文件**，且不做冲突检测——所以弹窗必须把这句写出来。

回退**不可撤销**：回退前不拍快照，且会删掉所有「未来」检查点的 ref。

## 6. 本次重设计一并修掉的缺陷

| 缺陷 | 后果 | 修法 |
| --- | --- | --- |
| `messageCount` 被 run 结束推进后又被回退选点复用 | 回退文件时选中**上一轮**的快照，文件多退一轮 | 新增不可变的 `captureMessageCount`，回退选点只认它；`messageCount` 留给 run 级 diff |
| 分页会话拿窗口相对下标比绝对检查点边界 | 长会话一个检查点都选不中，且把全部 ref 判成「未来的」删掉 | `resolveAbsoluteMessageIndex` 统一换算，捕获/推进/选点/run-diff 四处同底；存量数据按下面的降级规则 fail closed |
| 回溯不重置 `messagePaging`，且分页合并对磁盘总数取 `Math.max` | 落盘走 partial merge，被删消息重启后**复活** | 新增显式意图字段 `truncateToTotalCount`（见下）；回溯走唯一允许缩短时间线的写盘路径 |
| 「空快照防误删」闸把回退到第一条消息也当成竞态丢弃 | 回退到开头永远存不下去，重启原样复活 | 声明了权威总长即视为明确意图，闸不再拦 |
| 还原部分失败时抛错，抛在裁剪对话之前 | 文件改了一半、对话一条没删的分叉态 | 还原返回结构化结果不抛错；失败如实写进说明 |
| changeId 级回退早已随 Platform 工具契约漂移变成 no-op | 没有检查点时勾「同时回退文件」= 静默什么都不做，还弹「已回到所选时间点」 | 删掉该路径；没有快照就如实告诉用户回不了 |
| 回溯算两遍，第二遍失败时 `return session` | 文件已回滚、对话原封不动，且无任何提示 | 只算一遍；未落地时抛错而不是静默放弃 |
| 文件还原不持工作区互斥锁 | 可与发送路径的快照捕获并发写工作树 | 走 `runWorkspaceMutationExclusive` |
| 清排队提交用 `activeFolderId` 当 key | 队列按成员会话 id 存，永远清不掉 | 改用成员会话 id |
| `nextStepSuggestionCache` 不清 | 回溯后继续推荐已不存在的下一步 | 一并置空 |

### 6.0 对抗评审补修的一轮

四维评审 + 三票证伪抓到的，全部是「typecheck 全绿但功能不生效」那一类：

| 缺陷 | 后果 |
| --- | --- |
| `projectProductConversationForUi` 的投影白名单漏登记 `system-notice` | `SystemNoticeMessageRow` 整个是死代码；说明渲染成蓝色用户气泡、还带一颗回溯按钮 |
| `normalizeStoredCheckpoint` 不读 `captureMessageCount` | 只写不读，每次冷启动后全部检查点回落到会推进的 `messageCount`，「多退一轮」的修复对所有恢复会话失效 |
| 存量检查点是窗口相对下标 | 分页会话里全部落进「保留」，`last()` 挑到回退点**之后**的快照（见 6.1） |
| 连续回退把上一次的说明一并删掉 | 两次回退就能把错位痕迹洗干净（见 2.3） |
| 文件能力档拿 `changedFiles` 证据当闸门 | `project:run` 改的文件一条证据都没有 → 用户看不到本来可用的还原选项（见 2.2） |
| 选项文字点不动（`Radio` 自己就是 `<label>`，文字是它的兄弟节点） | 不可撤销的确认框里点了没反应，或用户以为选中而实际提交默认档；改用 `htmlFor` 关联 |
| 回退说明被记忆证据桥按 role 判成 `user_stated` | 机器写的、带祈使句的说明以「用户原话」入库，之后被 `memory.recall` 注回 |
| 中止运行留下的 `isRunning` 工具块被计入次数 | 说明向模型陈述一次根本没跑到底的调用 |
| 说明用现在时断言磁盘状态 | 违反本文档 §4 自定的写作纪律，重放时会过期成假话 |
| 弹窗文案「这轮之后的 N 轮」 | 计数含本轮，差一轮 |
| `getRewindPlan` 裸传 | 实现层回落到「活跃会话」，非活跃面板算的是别的会话的预览 |
| 通知在模型历史里是一条匿名 user 消息 | 被算成一轮真实诉求，尾保护窗口变成「通知轮 + 当前轮」，挤掉回退点前那个真实轮次（见 4.1） |
| 通知在转交简报 / 下一步推荐里被标成 `User:` | 辅助模型把回退说明当成用户最后一次诉求 |
| 确认框挂载条件绑在「会话是否 idle」上 | 用户盯着弹窗时会话被推成运行中（hook 自驱 / 定时任务 / 排队 flush），弹窗连同已选选项凭空消失；改为只收起入口图标、弹窗留着并禁用确认 |
| 通知没有旧版认得的降级标记 | 旧版本 fail **open**（判成 `turn-input`），通知长出回溯按钮并成为翻页/分节的轮边界；补 `guidanceStatus: 'sent'` 让降级读法 fail closed |

### 6.1 存量检查点的降级规则

`captureMessageCount` 之前的存量检查点记的是**捕获当时内存里的相对下标**，而回退比较的是绝对
下标。相对值恒小于绝对值 → 分页会话里全部落进「保留」→ `last()` 挑到的是回退点**之后**的快照，
勾了「同时回退文件」会被还原到几轮之后的树，正确的快照一个都不会被淘汰。

所以 `resolveCheckpointCaptureBoundary` 拿不准时返回 **null**，调用方两头都不碰：既不拿它还原文件，
也不当成「未来的」去删它的 git ref（删错就永久没了）。只有两种情形边界可信——带
`captureMessageCount`（新数据，绝对），或会话没有分页（`loadedFromIndex === 0`，相对 === 绝对）。

该字段**只写不读**会让这条修复对所有重启后的会话失效，所以 `normalizeStoredCheckpoint` 必须显式
读它，且缺席时**不许**回落到 `messageCount`。

### 6.2 为什么截断需要一个显式字段

分页会话的保存是 **partial merge**：renderer 手上只有尾窗，主进程把窗口 patch 进磁盘数组，总长对
磁盘既有数量取 `Math.max` —— 这条「只增不减」是**必要的**安全网，否则一份陈旧的尾窗快照就能删掉
磁盘上的历史。

于是回溯不能靠「把 `messagePaging.totalCount` 改小」来截断（会被 `Math.max` 吃掉），也不能靠
「把 paging 置空走全量替换」（那会把窗口之前的旧消息一起抹掉）。截断意图必须自己说出来：

- 契约：`ChatSessionStateTimelineSnapshot.truncateToTotalCount`（`packages/ipc`）。
- 生产者：**只有** `persistRewoundChatSessionToDiskNow`，订阅驱动的普通保存永不填它。
- 消费者：`StateStore.buildNextTimelineMessages` 用它压过 `Math.max`；
  `shouldIgnoreDestructiveEmptySave` 见到它就放行（空窗口是意图，不是竞态）。

## 7. 已知残留（回溯**不**清理，说明里如实承认）

主进程侧仍持有被移除内容，且其中前两条模型可直接触达：

1. **工具 payload 与检索索引** —— `context:recall` 能把被回溯掉那几轮的工具结果原文搜回来。
2. **记忆库** —— 被移除内容可能已入库，并经 `memory.recall` 在后续任一轮自动注入。
3. **影子会话账本**（`ChatLedgerMirror`）—— append-only，只认「内容变异」不认「消息消失」，回溯后顺序错乱。
4. **`ActiveContextStore` 的 artifact** —— 每轮以 retained-context 尾块注入，回溯不碰它。
5. **turn-context cursor** —— 单调前进，`clearSession` 全仓零调用者。

要让回溯「真的抹掉」这段历史，需要新增专用 IPC 逐个回卷；在那之前，说明里明确写了
「被移除轮次的工具结果仍可能被 `context:recall` 检索到，除非用户重新提出，不要据此继续之前的工作」。
