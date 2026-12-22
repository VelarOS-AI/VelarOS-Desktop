# 聊天流式渲染

主进程把一次运行的产品事件经一条有序通道推给渲染层，渲染层按序写进会话状态，界面只渲染状态。Desktop 这一侧的几个件都在 `src/renderer/src/hooks/chat/runtime/hooks/useChatStreaming/`：

- `useChatStreamingListen.ts`：IPC 流事件的入口分流，判定每条事件该交给谁。
- `useChatStreamPacer.ts`（`createDesktopChatStreamPacer`）：把 `@velaros-ai/ui/conversation` 的 `ChatStreamPacer` 接到事件应用器 `ChatStreamEventApplicator`，按帧放出事件；正文与思考经揭示账（`ChatStreamRevealLedger`，`hooks/chat/runtime/models/`）逐字写进会话。
- `useChatStreamingFinalize.ts`：`done` 与 `end` 配齐后的终态收口。
- `useChatStreamingLifecycle.ts`：开流清场、用户中断、丢弃状态、退出前排空。

## 流里有什么

当前 Platform 主聊天（`ConversationRuntime`）只发四类事件：

- 产品消息 `notice`：`conversation-text` 是回合正文，`preview` 是 Platform 已拼好的整段预览，协议接纳后 `accepted` 以正式消息身份替换，`rejected` 撤回预览；Platform 每来一段文字就有一次新预览，主进程按回合节流后才发（回合第一段立即发，之后最多每 150ms 一次，接纳与撤回立即发并替掉欠着的预览，别的事件发出前先把欠的发掉；`ConversationTextBoard`，`src/main/application/runtime/ConversationText.ts`）；`conversation-script` 是脚本卡，模型写 execute 或 observe 声明时建卡（编写中），声明写完转为执行中并带上源码；execute 卡由回合追踪的执行摘要（Platform 的 `ActTurnTrace.executions`）按「本回合第几段 execute」对上，补上状态、失败原因、耗时与调用明细；observe 卡由追踪的观察摘要（`ActTurnTrace.observation`）补上：登记那一回合给出登记结果，之后每个回合喂进那一帧的观察运行换成最近一次的调用、结局与耗时。外部效果未知不在卡上说：脚本本身没出错就算成功。协议没通过的回合发 `discarded` 撤卡（`ConversationScriptBoard`，`src/main/application/runtime/ConversationScripts.ts`）；同一回合的追踪会重读，喂进这一回合的观察运行只记在第一次读到这一回合时登记着的那张卡上，不跟着这一回合新登记的卡走；`conversation-agent` 是子 Agent 线程，父任务脚本里每次用 `velaros:agents` 派发或续跑子任务一个，由回合追踪的子任务摘要（`ActTurnTrace.agents`）给出任务、状态、这一段最后的回答，并带上派发它的那张脚本卡（`anchorId`）；等父任务回答问题是 `awaiting_input`，待核对算失败，被取消或中断是 `aborted`，运行收尾时还没收束的按中断收掉（`ConversationAgentBoard`，`src/main/application/runtime/ConversationAgents.ts`）。回合边界、定时重读与收尾的追踪读取排成一条队（`ConversationTraceQueue`）：运行期间每秒重读执行中的当前回合与还有子任务在跑的回合，父脚本等子任务时看得到子任务在跑、跑完，父任务进了后面的回合、子任务在后台跑完时线程也跟着收束，脚本卡里的调用也随执行陆续出现；`conversation-thinking` 是回合思考，Platform 的 `reasoning` 事件逐字到达，主进程按回合累积全文、节流后整段下发（`update`，回合第一段立即发，之后最多每 150ms 一次，别的事件发出前先把欠的发掉），那一回合的响应作废时发 `rejected` 撤掉（`ConversationThinkingBoard`，`src/main/application/runtime/ConversationThinking.ts`）；`conversation-request` 是封存的模型请求，只进调试面板；`conversation-run-changes` 是项目会话这一轮的改动（运行终态之后由独立 worker 异步补发，不阻塞结束，见 [本轮改动卡](./architecture.md#本轮改动卡)），渲染层记在运行消息的 `runChanges` 上，回答末尾画成改动卡。
- 运行状态 `state`：阶段、轮次、用量与上下文占用、限流等待、等待确认或输入，以及终态 `done` / `aborted`。用量带上供应商报告的前缀缓存读写（没报告就不带），费用估算按缓存价算那一截。`done` 带上这次运行里改过的目标的状态（目标完成时界面把「已处理」那一行换成目标完成摘要，`conversationDone`，`src/main/domain/rules/ConversationRules.ts`）。Platform 的完成检查结果不在界面上显示，只在运行没完成时用它的原因码解释终态。
- `error` 与 `end`：主进程在 `done` / `aborted` 之后补一条 `end`，出错时发 `error` 再补 `end`。

同一次运行的回合思考、正文与脚本卡落在同一条助手消息里（`conversation:run:<runId>`），思考块排在同一回合的正文前面；由 `applyNoticeToSession`（`src/renderer/src/hooks/chat/state/stream/chatStreamConversationState.ts`）按 id 原位替换，重放幂等。投影到界面时，每张卡的描述只取它脚本第一行的注释，没写注释时界面按第一次调用的「模块 · 操作」兜底；回合里的旁白照常作为正文显示（`scriptExecutionProjection.ts`）。子 Agent 的运行记录保存在会话的 `workerThreads` 中，聊天卡挂在 `anchorId` 对应的脚本卡后面。点击聊天卡会在右侧文件栏打开对应子任务的页签，每个 `threadId` 只打开一份。续做任务的页签保留该次任务携带的历史消息。切换子任务与文件页签时保留未保存的编辑内容。上次停在运行中的会话恢复时，还在编写或执行中的卡按取消收掉，还在跑的子 Agent 线程按中断收掉。

Desktop 要求主模型在调用 `velaros:agents` 的 `start` 或 `resume` 时用界面语言填写本次任务的短标题 `title`，完整要求写入 `task` 或 `input`。聊天卡、文件页签、定时任务和调试支线优先展示派发标题。没有独立标题时从任务说明提取标题，续接中断任务时沿用原题。

## 一条事件从 IPC 到屏幕

1. 主进程 `ChatStreamBridge` 先把事件写进会话的流恢复日志、拿到序号，落盘成功才经 `Chat_StreamEvent` 投递给窗口。写盘失败时补一条不带序号的错误事件。
2. `useChatStreamingListen` 在磁盘水合完成前直接忽略流事件（水合后由恢复日志回放补齐）。带序号的事件先过 `ChatStreamIngressOrder` 按序合流，只把连续的序号往下交；发现缺口就向主进程取恢复快照（`Chat_GetStreamSnapshots`）补上，已经投影过的序号不再重放。
3. 按会话状态分四个去向：
   - 后台会话的实时事件先进入积压队列。终止事件和运行后改动通知触发就地回放；恢复快照到达、开始下一轮或退出窗口时也先排空队列，使已接收的答复按序进入会话和归档。
   - 等待确认或输入的会话：`applyCachedInOrder` 先排空起搏器积压再按序直写，确认卡和它之后的内容保持顺序。
   - 已停但可恢复（断连后又来事件）：先 `markSessionRecoveredStreaming` 拉回流式，再走直播路径；不可恢复的只吃掉序号。
   - 前台活跃流：交给起搏器。入口层自己不写会话。
4. 起搏器按帧放出事件：正文与思考的快照先过揭示账，比已交出去的字长出来的那一截进起搏器的正文通道，按字符预算逐帧吐（速度带惯性，积压多了平滑提速），吐出的字按先进先出换回「到这个位置为止」的整段快照写进会话；接纳时没有多出字、撤回、对不上前缀的快照照结构事件排在这些字后面。结构事件每帧一个；`done` / `end` 挂起到前面的积压放完再应用；`error`、`aborted`、`awaiting-confirmation`、`awaiting-input` 先排空积压再立即应用。Desktop 用自己的分类器（`classifyPacedEvent`）把事件和序号一起交给起搏器，不经界面事件类型往返。
5. 每应用一项就推进 `ChatStreamProjectionCheckpoint`，写回会话的 `streamRecoveryCheckpoint`；会话快照落盘后主进程按它裁剪恢复日志。游标只在真正应用后推进，所以重载后从落盘快照对应的位置接着回放，已经进了快照的部分不会重放。

恢复日志只接受当前流协议事件。`readRecoveryItem`（`src/main/domain/rules/StreamingRules.ts`）校验事件和序号；非当前协议或损坏项使读取明确失败并保留原日志，不转换成占位项。检查点只记录连续游标与已投影序号，不维护旧正文增量偏移。

## 聊天里的媒体生成

模型目录标注经供应商确认的生成类型。发送使用 Platform 选择的专用端点。OpenRouter 使用图片、视频和语音目录，OpenAI 及对应兼容网关使用专用图片和语音端点。生成输入是本次文字提示。

主进程在媒体请求前发布 `conversation-media` 占位，成功后先保存二进制文件，再用同一运行和块身份发出本地引用。生成失败或停止时同一块结束加载。媒体文件归属会话目录，随会话删除。聊天时间线和恢复日志只保存状态和引用；界面用本地媒体协议预览图片或播放视频和音频。

## 界面层只渲染状态

- `@velaros-ai/ui` 的 `MessageMarkdownBlocks.tsx` 直接渲染会话状态里的文本，不维护落后于状态的影子文本。正文与思考的上屏粒度是起搏器一帧吐出的字。
- 刚上屏的字由 `streamTextFade.tsx` 淡入：相隔 48ms 内上屏的字并成一批、一个 span，300ms 淡完后并回普通文本；进度只由批次的上屏时刻决定（Web Animations 的绝对 `startTime`），重挂载、元素复用、StrictMode 双调用都不会从 0 重播；只动 opacity；系统开了「减少动态效果」就不淡入。流结束后多留一个淡入时长再切到静态渲染，最后一批字不会被顶成不透明。
- Streamdown 按插件函数名缓存 unified 处理器，所有块共用一个，所以淡入的 rehype 插件（`velarStreamFadeTextPlugin`）只给文本节点标偏移、不存块状态，切分由渲染期组件从 context 读本块的计划。

## 收尾

正常流事件先持久化，再带真实序号进入合流与投影。写盘失败通知是唯一不带序号的错误事件：前后台都先排空已有正文，再直接写入失败状态；它不进入恢复队列，也不推进恢复确认。接收游标只负责去重，实际投影检查点才可随会话落盘用于日志回收。

改动采集不属于运行完成回执。执行句柄真实关闭、终态持久化后即可结束并接收下一轮；独立 worker 读取原运行回合及其子会话的受控事务，解析与补丁整理不占 Electron 主线程。完成后沿原流桥写入恢复日志，按 `runId` 补到原助手消息；前台按序直写，后台立即回放落盘，不重新开启流式状态。删除会话与应用关闭会取消并排空后台采集，采集失败只记日志，不改写已经确定的执行终态。

用量遥测保留已报告请求的完整计数，按运行与回合组成的请求身份去重；更正或恢复回报更新原记录并保留首次计量时间。长会话的用量不按界面预览条数截断，旧日志没有请求身份时按回合、时间、服务商和模型匹配。

- `finalizePendingStop`：`done`（带运行结果）与 `end`（流关闭）是两个独立信号，两者齐了才按结果完成。只有 `end` 时保留已收到的失败、中止或等待交互状态；仍在运行的任务显示缺少运行结果的错误，保留输出供继续。停止中的任务仍等待取消回执。传输关闭不能证明任务成功，也不能清掉仍可回答的交互卡。
- 开新一轮前 `prepareSessionStreamStart` 先排空旧积压、收掉上一轮的 done/end，再清场；残留信号不会被新流当成自己的尾巴。
- 流式状态放在模块级 `chatStreamingStore`，跨 HMR 保留；`useChatStreamPacer` 挂载时为停在半路的 done/end 收口。退出前 `flushAllPendingEvents` 把起搏器里还没应用的事件落进会话，随后同步落盘。

## 约定

- 逐字揭示只有一个时钟：起搏器。揭示在应用层做（揭示账按快照差量逐段写进会话），界面层不再按可见长度另排节奏，否则会出现「正文和下面的卡片并行打字」。同一段正文的相邻快照并进起搏器的同一个正文块，脚本卡等结构事件排在前面的字吐完之后。
- 揭示账写进会话的每一步都是整段前缀快照，重放幂等；一个快照揭示完整才确认它的流序号，重载后从没揭示完的那条快照接着回放。揭示从会话里这个块现有的字接着吐（后台积压回放、快照恢复都绕过起搏器直接写会话），预览与思考只会变长：比现有的字短、又是它前缀的快照是过时的，不回退。
- 淡入只能装饰已经写进会话的字：不许用 opacity 队列、延时 state 或组件里的文本副本推迟显示。
- 需要「揭示完成」这个概念时，它等价于流结束（`!isStreaming`），不另设门控。

## 当前活动说明

运行状态行与 Workbench 共用 UI 包的 `readConversationLiveActivity`。宿主只负责投影运行态和当前消息，并提供额度等待说明；脚本标题沿用源码首行注释。等待/停止等状态优先，其余按当前思考或正在执行的卡片展示具体活动，无具体内容再回落到阶段名。状态行不使用历史 trace，避免已结束工具和旧思考覆盖当前阶段。活动标题更新不重置运行计时。
