# HTML 实时预览：协议解析开关的权威来源

2026-07-16 首次真机验证 HTML artifact 流式传输时发现整条链路失效并根治。改动流式解析
开关、`produce_artifact` 可用性或 stream-start 链路前必读。

## 仓库边界与维护流（2026-07-19）

可复用机制的权威来源已迁到公开仓库
[`Error-Zhang/VelarOS-HTML-Artifacts`](https://github.com/Error-Zhang/VelarOS-HTML-Artifacts)：
流式协议、补丁模型、沙箱文档、尺寸收敛、安全 URL 与 iframe bridge 都在公开包。Desktop 只
保留系统 skill、prompt feature、会话状态、Electron 接线、品牌 token 和产品 UI。

Desktop 必须消费公开仓库的**固定提交或正式版本**，不得重新建立 workspace 副本。通用修复
先在公开仓库加测试并发布，再由 Desktop 升级依赖；只涉及提示词、Widget 选择策略或 Desktop
交互的修改则只落 Desktop。`components/htmlPreview` 是私有宿主适配层，HTML Artifact 与 Widget
是它的两个并列消费者；公开 runtime 不导入、不命名、也不依赖 Widget。

## 现象与根因

模型按 `<artifact>` 协议输出的 HTML 全部降级成 markdown 纯文本(渲染成普通表格/段落,
而非交互式制品 iframe)。链路(公开包 `src/protocol.ts`):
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
- **平铺(零内部滚动)**:shell 测量脚本的高度上报用**滞回收敛公式**(两处测量脚本共用
  `heightGuardScript` 单源):真溢出(`doc.scrollHeight > clientHeight`)时报
  `client + min(溢出量, 400)`;无溢出且子元素测量显著矮于当前框(>24px)才收缩;微差
  (≤24px)保持现高防振荡。
  **铁坑**:`doc.scrollHeight` 的下限就是视口高度,绝不能直接当"内容高度"上报——曾把
  400px 初始框当真实高度回报,iframe 永远缩不回去,巨大空白把制品后的尾部文字挤出视野,
  被误报为"回复没渲染完就没了"。外加 `HIDE_IFRAME_SCROLLBAR_CSS` 隐藏滚动条作视觉兜底。
  验证金标:让制品脚本自报 `scrollHeight-clientHeight` 必须 0px + 卡片高度贴合内容无空白 +
  制品后的尾部文字完整可见。
- **两源分歧振荡(contentFloor,真机踩坑)**:上面的公式里**增长分支信 scrollHeight、收缩
  分支信子元素测量**——两个来源一旦分歧(如 live 测量脚本漏算 body 上下 padding,系统性偏矮
  48px),iframe 高度就在两值间**永久振荡**(真机 833↔785 每秒多次),制品下方正文疯狂上下跳。
  根治双管齐下:①live `measureContentSize` 补齐竖向补偿(root 之上空间 `rootRect.top` + body
  底部 padding/margin/border,与静态脚本对齐),消除分歧源头;②`contentFloor` 地板——真溢出
  时刻的 scrollHeight 是内容高**真值**(此刻不被视口托底),记入地板,收缩分支 `max(base,
  contentFloor)` 不得低于它;DOM 变更(MutationObserver)/重渲染时地板归零,内容真变矮时先缩、
  过头由溢出分支纠正并重建地板,一轮收敛。**铁律:凡"增长与收缩使用不同测量来源"的自适应
  回路,必须有跨来源的单调地板,否则分歧=振荡**。
  验证:headless Chrome(`--headless=new --virtual-time-budget --dump-dom`)跑 harness,宿主
  复刻 HtmlPreviewFrame「收到 resize 即设高」回路,记录高度序列——修复前 `833 785 833 785…`,
  修复后 `833 833…` 首报即真值;换矮内容重渲染 `132 132…` 稳定收缩(100px+上下 padding 32,
  补偿分毫不差)。headless 坑:sandbox iframe 脚本不执行(去 sandbox 测)、rAF 不走帧(patch
  队列 flush 不了,用第二次 render 消息测收缩)。
- **vh 反馈回路冻结(viewportCoupled,2026-07-18 真机 bug)**:内容高是视口高的函数
  (`100vh`/百分比链——**流中被中止的截断半成品**尤其常见,如未闭合的 `min-height:100vh`
  容器+尾随内容)时,「按溢出增高→内容跟着增高→再增高」无限膨胀,聊天页高度失控。旧的
  400px 封顶只是**限速不是断环**,且子元素测量的 `rect.bottom` 本身就含全量溢出,实际把
  封顶也绕过了。根治在 `heightGuardScript`:每次溢出增长记录 (client, full),下一轮若
  `fullΔ≥clientΔ-24`(内容与视口同步增高)记一击,**连续两击判定视口耦合,冻结返回
  client**(不得回退到子元素测量——它含随视口增长的溢出,取它等于绕过冻结);真实 DOM
  变更(MutationObserver/重渲染)`resetHeightGuards` 后重新放行。验证 harness(宿主复刻
  「收到 resize 即设高」最坏回路):`min-height:100vh`+300px 尾内容,修复前 780→1080→1380
  持续攀升,修复后 780→1080 冻结稳定;2000px 真长内容一步到位不误伤;矮内容不受影响。
- **生成期不参与聊天流布局**:artifact `isStreaming` 时复用图片预览的全屏 Layer（顶栏与
  关闭按钮）做增量预览，聊天流内只保留稳定的生成占位；关闭 Layer 只隐藏预览、不中断生成。
  协议 close 后 Layer 自动卸载，最终 HTML 才首次挂载到聊天页平铺。禁止把半成品 iframe 的
  每次高度测量直接写回聊天流，否则浏览器补全未闭合标签造成的高度往返会和聊天自动跟随形成
  页面抖动。**生成层形态(2026-07-17 用户裁定)**:全屏融入——遮罩改**不透明应用背景**
  (`generationOverlay` 覆写共享暗色遮罩)、零面板框(无边框/圆角/阴影/白底,`generationFrame`
  透明),制品像直接画在应用背景上;顶栏标题/副标题/关闭按钮逐项覆写成应用前景配色(共享
  `velar-image-preview-*` 类是给暗底图片预览设计的白字,直接用会隐形)。图片预览本体也已
  全屏化(image 上限 82vw/72vh→94vw/84vh;注意该 css 文件 190 行起有一段**丢失媒体查询包裹
  的后置覆写块**,同名规则后者压前者,改尺寸必须两处同改)。
  **全屏层统一(用户裁定)**:artifact 生成预览与 widget 卡都消费中立预览适配层的
  `HtmlPreviewFullscreenLayer`(Radix Dialog,应用背景全屏,标题+可选状态行+关闭);widget 卡旧
  createPortal 暗色 previewOverlay 已删。开合语义(2026-07-18 用户反转旧「生成结束不自动
  关」决议):开流自动打开(isStreaming 变 true 触发,流中被关不复开);**生成完毕自动落回
  页面**——只在 streaming→完成的**边沿**收起全屏层(HtmlArtifactBlock `wasStreamingRef`),
  制品平铺回聊天流;挂载时已完成的历史制品不触发;工具组的 CornersOut 全屏按钮
  (HtmlPreviewToolbar previewLabel/onOpenPreview 插槽,widget 与 artifact 都接)随时重开。
- **滚轮透传**:平铺后 iframe 内部无可滚,wheel 事件被 iframe 文档吞掉(跨文档不冒泡),
  鼠标悬停制品上时聊天页滚不动——shell 在内部无溢出时把 wheel `postMessage`
  (`HTML_ARTIFACT_WHEEL_MESSAGE_TYPE`,公开 runtime 的 shell.ts 单源)给宿主,HtmlPreviewFrame 收到后向上找可滚
  容器 `scrollBy` 代滚。透传监听使用非 passive capture，并在转发时 `preventDefault`,保证
  同一次滚轮只推动宿主聊天页、不同时推动制品里的 `overflow` 滚动窗；独立打开下载 HTML
  (`window.parent === window`)时不拦截。frameHost 上也不再吞 wheel 的 stopPropagation。
- **品牌一致**:`htmlPreviewDocument.buildBrandTokenRootCss()` 渲染时从宿主根读取 app 主题+
  品牌 token(--foreground/--primary/--accent/--radius 等)注入制品 `:root`(映射成
  `--brand-*` 变量,自动随明暗主题);skill:html-artifact-output 指导模型默认用这些变量、
  按内容高度、背景透明、克制视觉。
- **不被折叠**:html-artifact 块在 `shouldRenderSegmentOutsideProcessedActivityDisclosure`
  中始终渲染在「已处理」折叠之外。
- **导出面三同源且纯净(用户裁定)**:查看源码=复制=下载,都是 `buildPortableHtmlDocument`
  (htmlPreviewDocument.ts)产出的**纯净可独立运行文档**——doctype+meta+视觉 CSS(设计 CSS+
  品牌 token 快照)+模型内容(artifact 补丁离线应用为终态 DOM/style/script 标签);**不含**
  桥接、测量、补丁运行时、隐藏滚动条等宿主内部逻辑。渲染 iframe 仍走内部壳
  (buildHtmlPreviewFrameShell),运行与导出职责分离;快照 compiledHtml(内部壳产物)不再用于
  导出。源码视图 pre-wrap 软换行防长行右缘截断误报"不完整"。验证:纯净断言(无
  postMessage/ResizeObserver/applyPatches)+导出文件 file:// 独立打开脚本正常执行。

## 模型外包裹宽容剥壳（widget 与 artifact 同一管线,2026-07-17）

真机踩坑:新手引导演示步里模型给 `show_widget` 的 widget_code 用 `<![CDATA[ ... ]]>` 整体
包裹。HTML 解析器把 `<![CDATA[` 当 **bogus comment** 处理——一路吞到下一个 `>`,恰好是
`<style>` 开标签的 `>`,于是 `<style>` 被吃进注释,整段 CSS 以正文文本渲染(用户看到满屏
CSS 文字)。CDATA 只在 XML 里透明,HTML 里从来不是。

根治(运行时宽容+引导明确双保险):

- **单源剥壳原语** `normalizeHtmlArtifactSource`(公开包 `src/shell.ts`):只剥
  「包住整块内容」的外层包裹(CDATA、markdown 代码围栏,最多 3 层嵌套),流式半成品允许尾
  标记未到达;无包裹时原样返回。widget 与 artifact 协议**两条链路共用这一个入口**:
  `WidgetToolRender`(含历史快照回读——旧坏数据自愈)、`createWidgetArtifactVersion`、
  `HtmlArtifactBlock`、`buildHtmlArtifactDocument`(静态文档兜底)、
  `inferHtmlArtifactContentKind`(CDATA 包裹的 `<svg>` 也能正确判 svg)。
- **引导**:show_widget 参数 note、skill:widget-visual-output、skill:html-artifact-output 均
  明示「直接传原始片段,不要 CDATA/代码围栏/额外转义」。真机验证:提示词更新后同任务模型
  首发即输出裸 `<style>` 开头片段。
- 验证金标:同一份坏 payload 喂真实 shell 管线(buildHtmlArtifactShellDocument+render 桥),
  剥壳前=CSS 全文变文本(1:1 复现),剥壳后=组件完整渲染。

顺手抓到的真 bug:`liveRenderTailScript` 里 `resizeObserver.observe(body)` 引用不存在的裸
`body`(那只是 measureContentSize 的局部变量),顶层 ReferenceError 报成 phase:'window' 良性
错误并**打断后续 MutationObserver/resize/load 监听挂载**——制品交互后高度不再重报。已改
`document.body` 并加存在性守卫(静态路径本来就用 document.body)。教训:shell 内联 JS 没有
typecheck 覆盖,新增引用必须走真实 iframe 渲染验证(错误日志面板抓 phase:'window' 上报)。

## 模型「骨架即收笔」失效模式(2026-07-17 真机双复现)

现象:制品只剩无样式骨架(裸文本观感),用户以为是前端截断。取证结论:**前端没丢任何字节**
——弱模型(airjelly/deepseek-v4-pro)思考里明确计划「骨架→样式→内容→脚本」,正文却只写一个
骨架 patch 就 `</artifact>` 收笔,finish=**stop**(模型自己 EOS,两次复现均精确终止在
`</artifact>`)。根因=模型把 skill 里「先骨架、后续 patch」的**流式编排**误读成**多轮计划**,
而 ReAct 循环对纯文本回复不再启轮,"后续"永远不来。

- **根治(skill 铁律)**:生成方式加铁律——全部 patch 必须在**本条回复内**连续写完才允许
  `</artifact>`;只发骨架就闭合=定稿成裸骨架。真机验证:同类请求从 664/1119 字符骨架即停
  → 4037 字符含脚本 patch 完整闭合,时钟制品实时走秒。
- **可观测性(曾经全盲)**:finishReason 此前只活在内存 diagnostics,截断/异常关流零痕迹。
  已补三点:①Consumer 流末**无条件** log(finishReasons/hasToolUse/token 数,永久探针);
  ②recorder 未知 finish 原因不再静默丢弃(非 stop/tool_calls 一律产 diagnostic,恢复判据
  另有白名单不会误触发续写);③usageTelemetry 持久化通道带上 finishReasons/rawFinishReasons。
- **诊断坑**:hooks debug 投影对 rawResponse 数组有 200 项上限(尾部有 `…(+N items)` 标记,
  别漏看);全量用 `debug --full`。transcript 剥 html-artifact payload,htmlLen=0 ≠ 空制品。
- **已知未补的韧性缺口**(蓝图见 workflow 判定,未实施):①Consumer hasToolUse 轮的
  finish=length 截断被静默放行(自动续写被跳过);②同轮 2 次续写耗尽后 run 以 error 终止,
  SoloLoop 无 MODEL_OUTPUT_TRUNCATED 反应式自纠分支。真实 length 截断接报后按蓝图补。

## 流式呈现「样式先行」策略已否决(2026-07-18 真机试过,勿再试)

曾把 skill:html-artifact-output「生成方式」重排为**骨架→基础样式→内容逐块 append**(意图:
组件出现即带最终样式,消除先裸后补闪变)。真机(hooks 驱动)实测**效果更差被用户当场否决
回退**:基础样式 patch 体量大,输出期间预览长时间整片空白(只有"正在生成 HTML…"),随后
内容成块砸出——观感不如原版「骨架→内容→样式」的逐字逐块渐进流式("一点一点流式出现"
的生长感比"最终样式一步到位"更重要)。skill 保持原版顺序(v1.0.0);若再想优化首帧样式,
方向应是**极小的种子样式**(几行关键排版规则)而非全量样式前置。

## 中止流必须封口 artifact 协议(2026-07-18)

用户中止(stop 按钮)走 `interruptActiveStream`,**不经过** `finalizePendingStop`——此前
html-artifact 协议在这条路上从不 finalize,制品块永久卡 `isStreaming:true`:内联占位一直
转、全屏层每次进会话被 `isStreaming` 效应重新拉起,且该状态会**落盘**。三层修复:

1. **中止即封口**:`useChatStreamingTypingFlush` 新增 `sealHtmlArtifactProtocol`,
   `interruptActiveStream` 在 flush 文本后调用——截断内容定格为最终制品,与正常收流同轨
   (finalize 对 mode:'artifact' 发 artifact-close)。
2. **恢复自愈**:`restoreSessionFromDisk` 里 `sealStreamingHtmlArtifactBlocks` 把落盘的
   `isStreaming:true` html-artifact 块一律封口(流已不存在,存量坏数据自此自愈)。
3. 截断半成品挂载后的高度安全由上文 viewportCoupled 冻结兜底(截断文档是 vh 反馈回路的
   高发形态)。

铁律:**每条流终止路径(正常收流/中止/崩溃恢复)都必须让流式协议块走到封口**;新增终止
路径时检查 html-artifact(以及未来任何流式协议块)不会卡在 streaming 态。

## promptFeatures 会话粘性不跨重启(已修)

行为不一致(同任务时好时坏)的根因不是模型:`restoreSessionFromDisk` 调用
`resolveStoredChatSessionFields` 时漏传 `promptFeatures`,resolver 返回 `[]` 且在 spread
顺序上覆盖了磁盘真实值——**重启后旧会话 feature 全灭**,省略 config 的追问(粘性回落)
解析开关不再打开,合法协议输出被当纯文本渲染。修复=调用处补传 `stored.promptFeatures`。
诊断时的另一个坑:「连接中断。请检查网络或稍后再试。」占位文本会被误读成模型降级输出,
判定前先看 text 内容。

## artifact 自动修复已彻底移除（2026-07 用户裁定）

原 `htmlArtifactRepairBridge`（renderer bridge + 当时 workspace 包的 `repair.ts`）是个
「自愈」兜底,但两处都错:

1. **不是静默的**:修复走 `sendMessage({isGuidance:true})`——一次完整可见的对话往返,把
   「你正在执行 HTML 实时预览异步修复收尾请求…」当引导气泡注入,模型再可见地回一条。污染对话。
2. **触发信号太粗**:旧预览错误事件由 iframe 外壳对**任意** `window.onerror` /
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
