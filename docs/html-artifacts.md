# HTML 制品

模型按 `<artifact>` 协议输出的 HTML，在聊天里生成、预览，完成后平铺成沙箱 iframe。三方分工：

- `@velaros-ai/ui/html-artifacts`（VelarOS-UI 仓 `packages/ui/html-artifacts/`）：增量协议解析、沙箱文档、尺寸控制、外链白名单。产品无关，模块卡片与不变量在该目录的 `MODULE.md`、`spec/invariants.md`。
- `@velaros-ai/ui/conversation`：聊天里的制品块 `HtmlArtifactBlock`、生成层与预览外壳（`html-preview/`）。
- Desktop：把会话里的制品块投影给界面、落盘，恢复时封口。

## 当前状态

- 当前 Platform 主聊天不产生新制品。宿主指令（`ConversationRules.buildHostInstructions`）里没有 `<artifact>` 协议；正文以 `conversation-text` 通知整段下发，由 `applyNoticeToSession` 写成普通文本块，不经过协议解析。旧内核时代挂在正文增量上的流式解析已随增量通道一起删除。
- 存量会话里的 html-artifact 块照常渲染、导出。中止或崩溃时以流式态落盘的块，`restoreSessionFromDisk` 里的 `sealStreamingHtmlArtifactBlocks` 在恢复时一律封口，否则它们会一直停在「正在生成」。
- 接回时两边都要接：给模型下发协议说明；在 `conversation-text` 的正文快照上跑 `htmlArtifactProtocol`（快照是整段文本，按已解析的前缀续跑，而不是按增量拼接）；每条终止路径（正常收尾、中止、出错、等待交互、退出、重启恢复）都要让块走到封口。

## 界面层的约定（UI 包）

- 生成期在全屏生成层（`HtmlPreviewFullscreenLayer`）里增量预览，聊天流内只留稳定占位，用户收起生成层后改在固定高度的区域里接着预览；协议关闭后才把最终 HTML 平铺挂进聊天流。开流时自动打开、完成那一刻自动收起，用户中途关掉的不再自动打开。理由：半成品 iframe 的高度会随浏览器补全未闭合标签来回跳，直接写回聊天流会和自动跟随互相拉扯，页面抖动。
- `resolveHtmlArtifactPresentation`：流已结束却没有可渲染内容时给 `incomplete` 终态，不回落到「加载中」。回归测试：`tests/src/renderer/components/chat/htmlArtifactPresentation.test.ts`。
- 尺寸由注入 iframe 的尺寸控制器（`html-artifacts/utils/size-controller.ts`）收敛：溢出时的 `scrollHeight` 做单调地板，连续两轮随视口等量增长就冻结；宽度连续两轮随宿主加宽而增长就冻结回首个可用宽，`maxWidthRatio`（3）封顶，宽度冻结不因 DOM 变更解冻；宿主缩放超过可用宽 4 倍（`hostMaxScaleDownWidthRatio`）就不再缩小。理由：凡是回传值会被宿主变成尺寸再喂回 iframe 的轴，都会闭成反馈回路，只守一个轴等于只堵一半。
- 外层包裹（CDATA、markdown 代码围栏）由 `htmlArtifactDocuments.normalizeSource` 剥掉，制品块、导出与 Widget 共用这一个入口。
- 查看源码、复制、下载是同一份 `buildPortableHtmlDocument` 产出的纯净文档（页面内容加已应用的补丁），不含桥接、测量等宿主内部脚本；运行用的 iframe 外壳另行构造。
- iframe 报错按阶段区分：`window` / `script` 阶段是渲染后的良性运行时错误，静默；协议、补丁、渲染阶段的真破损才在卡片上显示重试（重载 iframe）。不做自动修复，也不向对话注入任何消息，自愈不能靠可见的对话往返。

## 验证

- 解析器可以离线测：`htmlArtifactProtocol.createState({ enabled: true })` 后用 `applyChunk` 喂真实输出、`finalize` 收尾，应得到 `artifact-open` 到 `artifact-close` 的事件；只开了标签、一个字节都没有时，`finalize` 也要产出 `artifact-close`。`<artifact>` 必须带 `id`；`version` 不写按当前版本 `1`，写了对不上就整段当 Markdown。
- 经 hook 验证时，`transcript` 里块的 `kind` 应为 `html-artifact`；它的字符串字段截到 600 字，判定看 `kind`，不看内容长度。视觉确认用截图。
