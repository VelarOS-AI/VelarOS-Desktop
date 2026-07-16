# HTML Artifact 流式渲染：协议解析开关的权威来源

2026-07-16 首次真机验证 HTML artifact 流式传输时发现整条链路失效并根治。改动流式解析
开关、`produce_artifact` 可用性或 stream-start 链路前必读。

## 现象与根因

模型按 `<artifact>` 协议输出的 HTML 全部降级成 markdown 纯文本(渲染成普通表格/段落,
而非交互式制品 iframe)。链路(`packages/html-artifacts/src/protocol.ts:948`):
`applyHtmlArtifactProtocolChunk` 在 `state.enabled===false` 时直接把整块当 markdown 返回。

**双重缺陷:**

1. **开关全局写死 false**:所有 stream-start 点(`useChatExecutionSendMessage` 两处、
   `useChatGatewayBridges` hook send + resolve-confirmation、`useChatExecutionResolveConfirmation`)
   都传 `htmlArtifactProtocolEnabled: false`,协议解析器从不被激活。
   修复:统一改为 `hasHtmlArtifactPromptFeature(effectivePromptFeatures)`(core 单源 helper)。

2. **ReAct 续流丢开关**(隐蔽竞态):即便首个 assistant turn 带对了 flag,模型一旦先调工具
   (如 `tool_map` 读 skill)再输出 artifact,工具调用后的**续流会新建 pending stream 状态**,
   丢失 stream-start 传入的一次性布尔 → enabled 回落 false → 降级文本。真机复现:
   **直接输出 artifact 稳定成功、读 skill 后输出却降级**。
   修复:`getPendingStreamState`(useChatStreamingSessionRegistry)从**会话 promptFeatures**
   兜底派生 enabled——会话贯穿整个 run 稳定,不依赖脆弱的 stream-start 布尔传递。

## 铁律

- 流式协议解析这类"贯穿整个 run"的开关,**权威来源必须是会话级稳定状态(promptFeatures)**,
  不能只靠 stream-start 的一次性参数——ReAct 多段流会丢。stream-start 参数可留作首帧提示,
  但 pending 创建/复用处必须能从会话兜底重新派生。
- 新增按 feature 门控的运行期能力时,同时检查:①提示词注入(main:shouldInject*)②渲染层
  解析/能力开关(renderer)——两者用**独立的 feature 源**,任一漏接都会「模型会用但前端不认」。

## 验证方式

- 真机金标:`--prompt-features html-artifact` 发"读 skill 后用 `<artifact>` 输出"任务,
  transcript 的 assistant 块 kind 应为 `html-artifact`(非 `text`);**必须覆盖带工具调用的
  续流场景**(直接输出会掩盖续流竞态)。3/3 带 tool_call 续流全部 ARTIFACT。
- 解析器本身可离线单测:`createHtmlArtifactProtocolStreamState({enabled:true})` 喂真实输出,
  应产出 artifact-open/update/close 事件。
- 坑:hooks `transcript` API 会剥掉 html-artifact 块的 payload 字段(html 等显示为空),
  判定用 block **kind** 而非 htmlLen;视觉确认用截图(制品带复制/下载/刷新/查看源码工具条)。

## 无壳平铺渲染与品牌风格（2026-07 用户裁定的展示形态）

制品在聊天流里的最终形态:**无壳平铺、品牌一致、hover 工具条**。

- **无壳**:`HtmlArtifactBlock` 不再用 WidgetToolShell 卡片外框/标题栏,直接融进聊天页;
  四个工具按钮(复制/下载/重跑/源码)悬浮右上角,hover 才显(`chromelessRoot`/`floatingActions`)。
- **平铺(零内部滚动)**:shell 测量脚本的高度上报用**滞回收敛公式**(两处测量脚本同款):
  真溢出(`doc.scrollHeight > clientHeight`)时报 `client + min(溢出量, 400)`(400 封顶防
  vh 反馈);无溢出且子元素测量显著矮于当前框(>24px)才收缩;微差(≤24px)保持现高防振荡。
  **铁坑**:`doc.scrollHeight` 的下限就是视口高度,绝不能直接当"内容高度"上报——曾把
  400px 初始框当真实高度回报,iframe 永远缩不回去,巨大空白把制品后的尾部文字挤出视野,
  被误报为"回复没渲染完就没了"。外加 `HIDE_IFRAME_SCROLLBAR_CSS` 隐藏滚动条作视觉兜底。
  验证金标:让制品脚本自报 `scrollHeight-clientHeight` 必须 0px + 卡片高度贴合内容无空白 +
  制品后的尾部文字完整可见。
- **滚轮透传**:平铺后 iframe 内部无可滚,wheel 事件被 iframe 文档吞掉(跨文档不冒泡),
  鼠标悬停制品上时聊天页滚不动——shell 在内部无溢出时把 wheel `postMessage`
  (`WIDGET_WHEEL_MESSAGE_TYPE`,shell.ts 单源)给宿主,WidgetFrame 收到后向上找可滚
  容器 `scrollBy` 代滚;同时删除了 frameHost 上吞 wheel 的 stopPropagation。
- **品牌一致**:`widgetHtmlDocument.buildBrandTokenRootCss()` 渲染时从宿主根读取 app 主题+
  品牌 token(--foreground/--primary/--accent/--radius 等)注入制品 `:root`(映射成
  `--brand-*` 变量,自动随明暗主题);skill:html-artifact-output 指导模型默认用这些变量、
  按内容高度、背景透明、克制视觉。
- **不被折叠**:html-artifact 块在 `shouldRenderSegmentOutsideProcessedActivityDisclosure`
  中始终渲染在「已处理」折叠之外。

## promptFeatures 会话粘性不跨重启(已修)

行为不一致(同任务时好时坏)的根因不是模型:`restoreSessionFromDisk` 调用
`resolveStoredChatSessionFields` 时漏传 `promptFeatures`,resolver 返回 `[]` 且在 spread
顺序上覆盖了磁盘真实值——**重启后旧会话 feature 全灭**,省略 config 的追问(粘性回落)
解析开关不再打开,合法协议输出被当纯文本渲染。修复=调用处补传 `stored.promptFeatures`。
诊断时的另一个坑:「连接中断。请检查网络或稍后再试。」占位文本会被误读成模型降级输出,
判定前先看 text 内容。

## artifact 自动修复已彻底移除（2026-07 用户裁定）

原 `htmlArtifactRepairBridge`（renderer bridge + `packages/html-artifacts/src/repair.ts`）是个
「自愈」兜底,但两处都错:

1. **不是静默的**:修复走 `sendMessage({isGuidance:true})`——一次完整可见的对话往返,把
   「你正在执行 HTML Artifact 异步修复收尾请求…」当引导气泡注入,模型再可见地回一条。污染对话。
2. **触发信号太粗**:`velaros:widget-error` 由 iframe 外壳对**任意** `window.onerror` /
   `unhandledrejection` 上报（shell.ts:89-90,phase `'window'`/`'script'`）。这些是渲染**之后**
   的良性运行时错误——页面显示正常也会抛。调度器无 phase 过滤,一律触发可见修复。

**根治**:整条自动修复链删除（bridge 两文件 + repair.ts + index 导出 + 唯一接线点）。
改为 `HtmlArtifactBlock` 内联提示:仅当**结构性破损**（phase 非 `window`/`script`,即
protocol/patch/render）时,在卡片顶部显示一条不打扰的「渲染出问题 + 重试」细条,重试=重载
iframe,由用户决定,**不向对话注入任何消息**。良性运行时错误完全静默。

铁律:artifact 这类「自愈/兜底」禁止走可见对话往返;错误反馈就近放在制品卡上,且必须按
phase 区分「渲染真损坏」与「渲染后良性运行时错误」——后者静默。

## 顺带修复

`produce_artifact` 工具此前 `isAvailable` 用 Project-only 的 `hasWorkspaceRoot()`,在 system
空间 `runtime.unavailable`(模型被迫退路 `show_widget`)。已改执行根判据(同 office 工具族修复,
见 [../office-tools-hardening.md](../office-tools-hardening.md)),三空间可用。
