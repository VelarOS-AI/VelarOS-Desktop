# 聊天流式渲染：起搏器串行揭示

屏显节奏只有一个权威：`@velaros-ai/ui/conversation` 的 `ChatStreamPacer`（VelarOS-UI 仓 `packages/ui/src/conversation/stream/`）。思考、正文、工具卡按到达顺序逐段上屏，上一段没放完，下一段不出现。Desktop 这一侧只做两件事：

- `useChatStreamingListen.ts`：IPC 流事件的入口分流，判定每条事件该交给谁。
- `useChatStreamPacer.ts`（`createDesktopChatStreamPacer`）：把起搏器接到事件应用器 `ChatStreamEventApplicator` 与正文出口 `useChatStreamingTypingFlush`。

两个文件都在 `src/renderer/src/hooks/chat/runtime/hooks/useChatStreaming/`。

## 一条事件从 IPC 到屏幕

1. 主进程 `ChatStreamBridge` 先把事件写进会话的流恢复日志、拿到序号，落盘成功才经 `Chat_StreamDelta` / `Chat_StreamEvent` 投递给窗口。
2. `useChatStreamingListen` 在磁盘水合完成前直接忽略流事件（水合后由恢复日志回放补齐）。带序号的事件先过 `ChatStreamIngressOrder` 按序合流；发现缺口就向主进程取恢复快照（`Chat_GetStreamSnapshots`）补上，已经投影过的序号不再重放。
3. 按会话状态分四个去向：
   - 不是当前选中的会话：只进该会话的积压日志，终止事件到达时 `replayPendingLog` 就地回放、收尾并落盘。后台会话的答案靠这一步落盘，不等用户切回去。
   - 等待确认或输入的会话：`applyCachedInOrder` / `appendTextInOrder` 先排空起搏器积压再按序直写，确认卡和它之后的内容保持顺序。
   - 已停但可恢复（断连后又来事件）：先 `markSessionRecoveredStreaming` 拉回流式，再走直播路径；不可恢复的只吃掉序号。
   - 前台活跃流：交给起搏器。入口层自己不写会话。
4. 起搏器按帧放出事件，Desktop 侧用 WeakMap 取回投影前的源事件交给应用器；取不回（`reasoning` 除外）就抛错，不拿投影件降级应用。理由：投影会丢掉宿主字段，降级应用后的缺字段在真机上只表现为「某些卡片偶尔缺内容」，极难定位。
5. 每放出一段就推进 `ChatStreamProjectionCheckpoint`，写回会话的 `streamRecoveryCheckpoint`；会话快照落盘后主进程按它裁剪恢复日志。游标记到字符级、只在真正应用后推进，所以重载后从落盘快照对应的位置接着回放，已经进了快照的部分不会重放。

## 起搏器的规则

- 思考、正文、工具与结构事件归并成一条块 FIFO，按全局序号插入（不插到正在渲染的队首之前），每帧只处理队首块。队首没放完，后面的块不进会话状态：串行由构造保证。
- 正文与思考按字符预算逐帧放（`streamPaceBudget.ts`）：额度按真实经过时间累计；平时 96 字/秒，积压超出约 0.6 秒的量才提速，按约 0.9 秒追平定目标速度（封顶 720 字/秒），实际速度用临界阻尼弹簧去追，加减速都连续；目标里预扣速度滞后期间还会放掉的字，积压见底前速度已回到 96，结尾不会高速戛然而止。单帧最多 24 字，长帧只按 34ms 计时。
- 结构事件每帧一个，而且这一帧不攒字符额度，否则一串工具事件之后正文会一帧冒出一大截。同一工具调用的事件并成一块；子 Agent 线程事件（`worker-thread`）相邻并块，一帧最多应用 200 个。
- `done` / `end` 挂起到积压放完再应用（平滑收尾）；`error`、`aborted`、`awaiting-confirmation`、`awaiting-input`、`retrying-turn`、操作卡通知与 `turn-context` 调试事件先排空积压再立即应用。
- 调手感只改 `DefaultStreamPaceTuning`，一处生效。

## 当前主聊天的流形状

当前 Platform 主聊天（`ConversationRuntime`）不发 `text-delta` / `reasoning` 增量。正文以 `conversation-text` 通知下发：`preview` 是 Platform 已拼好的整段预览，协议接纳后 `accepted` 以正式消息身份替换，`rejected` 撤回预览（`applyConversationTextToSession`，`src/renderer/src/hooks/chat/state/stream/chatStreamConversationState.ts`）；脚本执行以 `conversation-script` 通知下发：模型写 execute 声明时建卡（编写中），声明写完转为执行中并带上源码；回合追踪的执行摘要（Platform 的 `ActTurnTrace.executions`）按「本回合第几段 execute」对上卡片，补上状态、失败原因与调用明细，协议没通过的回合发 `discarded` 撤卡（`ConversationScriptBoard`，`src/main/application/runtime/ConversationScripts.ts`）；observe 不展示。上次停在运行中的会话恢复时，还在编写或执行中的卡按取消收掉。同一次运行的回合正文与脚本卡落在同一条助手消息里（`conversation:run:<runId>`），投影到界面时，回合里够短的旁白收进该回合第一张卡的标题（`scriptExecutionProjection.ts`）。通知在起搏器里是结构事件：每帧应用一条，整段替换正文块。所以现在字符预算只作用在增量事件上（流协议 `chatStreamProtocol.bridgeAgentEvent` 仍支持），主聊天正文的上屏粒度是 Platform 的一次文本事件。

## 界面层只渲染状态

- `@velaros-ai/ui` 的 `MessageMarkdownBlocks.tsx` 直接渲染会话状态里的文本，不维护落后于状态的影子文本。
- 刚上屏的字由 `streamTextFade.tsx` 淡入：相隔 48ms 内上屏的字并成一批、一个 span，300ms 淡完后并回普通文本；进度只由批次的上屏时刻决定（Web Animations 的绝对 `startTime`），重挂载、元素复用、StrictMode 双调用都不会从 0 重播；只动 opacity；系统开了「减少动态效果」就不淡入。流结束后多留一个淡入时长再切到静态渲染，最后一批字不会被顶成不透明。
- Streamdown 按插件函数名缓存 unified 处理器，所有块共用一个，所以淡入的 rehype 插件（`velarStreamFadeTextPlugin`）只给文本节点标偏移、不存块状态，切分由渲染期组件从 context 读本块的计划。
- 思考增量只续写紧邻的最后一个思考块（`chatStreamTextState.ts` 的 `findMergeableThinkingBlockIndex`）；中间夹了工具卡或正文，后续思考就在它下方新开一块。加上 FIFO，「思考 → 工具卡 → 思考」按流里的真实位置逐段展开，不需要任何隐藏门控。

## 收尾

- 正文只经 `useChatStreamingTypingFlush.ts` 的 `applyTextDeltaToSession` 一个出口，它同时维护 markdown 块判定依赖的已放尾巴与 HTML 制品协议状态；绕开它直接拼消息文本，两者就与已渲染内容错位。
- `finalizePendingStop` 三道闸：正文缓冲没放空不收尾；`done`（带运行结果）与 `end`（流关闭）到达顺序不定，两者齐了才收尾；收尾时先封 HTML 制品协议，再写终态、停流、清缓冲。
- 终止事件可能比尾部 delta 先到（两条 IPC 通道）：有序号缺口时先暂缓终止事件，缺口补齐或 1.5 秒后（`DeferredTerminalGraceMs`）再放，前台后台一视同仁；用户主动中止不暂缓，那时缺口是预期的。
- 开新一轮前 `prepareSessionStreamStart` 先排空旧积压、收掉上一轮的 done/end，再清场；残留缓冲不会被新流当成自己的尾巴。
- 流式状态放在模块级 `chatStreamingStore`，跨 HMR 保留；`useChatStreamPacer` 挂载时把停在半路的缓冲提交或收口。

## 禁止

- 组件层不许再加逐字揭示或影子 `visibleText`：两个时钟追不上，就会出现「思考和下面的内容并行打字」。
- 不许按帧固定字数、按积压直接放大单帧字数、长帧补吐或整批排空；速度只能经弹簧平滑变化，否则节奏会随刷新率与主线程负载漂移，并出现突然冒出一大段。
- 淡入只能装饰起搏器已经放出的字：不许用 opacity 队列、延时 state 或组件里的文本副本推迟显示；不许回到「每帧把新字包成一个 CSS 动画 span」，下一帧 span 就被并回文本，动画只活一帧，元素复用还会重播。
- 需要「揭示完成」这个概念时，它等价于流结束（`!isStreaming`），不另设门控。
