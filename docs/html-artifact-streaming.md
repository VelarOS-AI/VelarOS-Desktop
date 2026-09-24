# HTML 制品的流式渲染

模型按 `<artifact>` 协议输出的 HTML，在聊天里边生成边预览，完成后平铺成沙箱 iframe。三方分工：

- `@velaros-ai/ui/html-artifacts`（VelarOS-UI 仓 `packages/ui/html-artifacts/`）：增量协议解析、沙箱文档、尺寸控制、外链白名单。产品无关，模块卡片与不变量在该目录的 `MODULE.md`、`spec/invariants.md`。
- `@velaros-ai/ui/conversation`：聊天里的制品块 `HtmlArtifactBlock`、生成层与预览外壳（`html-preview/`）。
- Desktop：提示能力 `html-artifact`、流式解析开关、会话状态里的制品块、封口与持久化。

## 当前状态

- 当前 Platform 主聊天不产生新制品。宿主指令（`ConversationRules.buildHostInstructions`）里没有 `<artifact>` 协议，主进程也不读 promptFeatures；正文以 `conversation-text` 通知整段下发，由 `applyConversationTextToSession` 写成普通文本块，不经过协议解析。解析只挂在正文增量（`Chat_StreamDelta`）的出口上。
- 存量会话里的 html-artifact 块照常渲染、导出。
- 接回时两边都要接：给模型下发协议说明，并让正文经过下面的解析出口。按能力开关门控的功能，提示词注入（主进程）与渲染层解析（renderer）各有一个开关源，漏接一边就是「模型会用、界面不认」或反过来。

## 提示能力 `html-artifact`

- 定义在 `src/shared/capabilities/DesktopPromptFeatures.ts`：内置（`builtIn`），只在 system 空间（`allowedScopes: SystemOnly`）；`widget` 同为内置，覆盖三个空间。内置能力只参与运行时装配，不进用户可选的能力面。
- `normalizeDesktopPromptFeatures` 总把内置能力并进去，`filterDesktopPromptFeaturesForScope` 再按空间剔除；会话创建、界面发送、持久化回读与能力回调都经这一处，所以 system 会话的 promptFeatures 里带着 `html-artifact`。hook 的 `--prompt-features` 是原样覆盖，不经归一。
- 渲染层的判定入口是 `hasDesktopHtmlArtifactPromptFeature`（`src/renderer/src/runtime/conversation/desktopPromptFeaturePolicy.ts`）。

## 解析开关的权威源是会话级 promptFeatures

- 规则：协议解析这类贯穿整轮运行的开关，以会话 promptFeatures 为准；开流时传入的 `htmlArtifactProtocolEnabled` 只是首帧提示。
- 理由：待处理的流状态随取随建，同一轮里模型调完工具续流会新建一份，开流时那个一次性布尔就丢了，续流里合法的协议输出会被当成纯文本。直接输出制品时一切正常，只有「先调工具再输出」才露馅，测试很难撞到。
- 落点：`useChatStreamingSessionRegistry.ts` 的 `getPendingStreamState` 每次都从会话 promptFeatures 重新派生（`resolveSessionHtmlArtifactEnabled`），与已有值取或。各开流入口（`useChatExecutionSendMessage`、`useChatExecutionResolveConfirmation`、hook 的 `createHookSendTask` / `resumeHookConfirmation`）也按会话 promptFeatures 传值，不写死。
- 本轮第一条 `turn-context` 调试事件里带 `runtime.html-artifact-protocol` 提示段时，`ChatStreamEventApplicator` 也据此打开开关（`hasHtmlArtifactProtocolPrompt`），以真正下发给模型的提示为准。
- promptFeatures 必须跨重启保留：`restoreSessionFromDisk` 把磁盘值按空间过滤后写回会话。重启后它若丢了，省略配置的后续发送就不再解析协议，同一任务表现为时好时坏。

## 正文出口与协议状态

- 正文只经 `useChatStreamingTypingFlush.ts` 的 `applyTextDeltaToSession` 一个出口：同时推进 markdown 尾巴与协议解析（`applyHtmlArtifactProtocolDeltaToSession`，`src/renderer/src/hooks/chat/state/stream/chatHtmlArtifactProtocolState.ts`，内部调 `htmlArtifactProtocol.applyChunk`）。协议只在完整、安全的边界上吐事件，残片留在 `state.buffer` 等下一段。
- 协议状态是纯数据：流进行中保存会话快照时，它随 `streamRecoveryPendingState` 一起存下（`captureChatStreamRecoveryPendingState`），renderer 重载后 `getPendingStreamState` 从这里恢复并接着解析。

## 每条终止路径都要封口

规则：流的每条终止路径都必须让协议块走到封口（`finalizeHtmlArtifactProtocolSession` → `artifact-close`）。漏封的块永远停在「正在生成」，每次进会话都会重新拉起生成层，而且会随会话落盘。

| 终止路径                                                                     | 封口位置                                                                                 |
| ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| 正常收尾（`done` 与 `end` 都到）                                             | `finalizePendingStop`，先封口再写终态                                                    |
| 用户中止                                                                     | `interruptActiveStream` 收到中止回执后调 `sealHtmlArtifactProtocol`                      |
| 断流报错                                                                     | `ChatStreamEventApplicator.applyError`                                                   |
| 终态 state：`error` / `aborted` / `awaiting-confirmation` / `awaiting-input` | `applyStreamState`（`isTerminalStreamStatePayload`）；等待态也算，运行会以新的一条流续上 |
| 退出前                                                                       | `flushAllPendingText` 把残余喂进解析器再封口                                             |
| 重启恢复                                                                     | `restoreSessionFromDisk` 里的 `sealStreamingHtmlArtifactBlocks`                          |

- 顺序：封口必须早于写终态。写错误终态会追加一条助手消息，而封口只改最后一条助手消息，晚一步就封到错误消息上了。
- 以后新增终止路径，要同时检查 html-artifact（以及任何流式协议块）不会卡在流式态。

## 界面层的约定（UI 包）

- 生成期在全屏生成层（`HtmlPreviewFullscreenLayer`）里增量预览，聊天流内只留稳定占位，用户收起生成层后改在固定高度的区域里接着预览；协议关闭后才把最终 HTML 平铺挂进聊天流。开流时自动打开、完成那一刻自动收起，用户中途关掉的不再自动打开。理由：半成品 iframe 的高度会随浏览器补全未闭合标签来回跳，直接写回聊天流会和自动跟随互相拉扯，页面抖动。
- `resolveHtmlArtifactPresentation`：流已结束却没有可渲染内容时给 `incomplete` 终态，不回落到「加载中」。回归测试：`tests/src/renderer/components/chat/htmlArtifactPresentation.test.ts`。
- 尺寸由注入 iframe 的尺寸控制器（`html-artifacts/utils/size-controller.ts`）收敛：溢出时的 `scrollHeight` 做单调地板，连续两轮随视口等量增长就冻结；宽度连续两轮随宿主加宽而增长就冻结回首个可用宽，`maxWidthRatio`（3）封顶，宽度冻结不因 DOM 变更解冻；宿主缩放超过可用宽 4 倍（`hostMaxScaleDownWidthRatio`）就不再缩小。理由：凡是回传值会被宿主变成尺寸再喂回 iframe 的轴，都会闭成反馈回路，只守一个轴等于只堵一半。
- 外层包裹（CDATA、markdown 代码围栏）由 `htmlArtifactDocuments.normalizeSource` 剥掉，制品块、导出与 Widget 共用这一个入口。
- 查看源码、复制、下载是同一份 `buildPortableHtmlDocument` 产出的纯净文档（页面内容加已应用的补丁），不含桥接、测量等宿主内部脚本；运行用的 iframe 外壳另行构造。
- iframe 报错按阶段区分：`window` / `script` 阶段是渲染后的良性运行时错误，静默；协议、补丁、渲染阶段的真破损才在卡片上显示重试（重载 iframe）。不做自动修复，也不向对话注入任何消息，自愈不能靠可见的对话往返。

## 验证

- 解析器可以离线测：`htmlArtifactProtocol.createState({ enabled: true })` 后用 `applyChunk` 喂真实输出、`finalize` 收尾，应得到 `artifact-open` 到 `artifact-close` 的事件；只开了标签、一个字节都没有时，`finalize` 也要产出 `artifact-close`。`<artifact>` 必须带 `id`；`version` 不写按当前版本 `1`，写了对不上就整段当 Markdown。
- 经 hook 验证时，`transcript` 里块的 `kind` 应为 `html-artifact`；它的字符串字段截到 600 字，判定看 `kind`，不看内容长度。视觉确认用截图。要覆盖「先调工具再输出」的续流场景，直接输出会掩盖开关丢失。
