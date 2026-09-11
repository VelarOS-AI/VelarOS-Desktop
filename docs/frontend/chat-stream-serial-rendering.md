# 聊天流式渲染：串行铁律

裁决（2026-07）：聊天流的屏显传播必须**完全串行**——思考、正文、工具卡按到达顺序逐段出现，
上一段没打完，下一段不出现。曾经的「思考揭示中不隐藏下方工具卡」决策已被推翻：它掩盖的
真问题是渲染层存在第二层打字机，而不是"要不要隐藏"。

## 单一起搏权威

屏显节奏只有一个权威：**状态层的 `ChatStreamPacer`**
（`@velaros-ai/ui/conversation` 的 `stream/chatStreamPacer.ts`，该包住 **VelarOS-Platform 单仓**：
`../VelarOS-Platform/packages/ui/src/conversation/stream/chatStreamPacer.ts`）。

- 思考 / 正文 / 工具 / 结构事件归并成单条块 FIFO，按全局 sequence 排序，每帧只吐队首块。
  字符预算见 `streamPaceBudget.ts`：按真实经过时间累计额度。吐字速度是带惯性的量（2026-09）：
  积压在从容区（约 0.6 秒的字）内保持 96 chars/s；积压变多时目标速度按「超出部分约 0.9 秒追平」
  抬高（封顶 720 chars/s），实际速度用临界阻尼弹簧去追——加速、减速都连续，一帧里不会突变；
  目标里预扣「速度滞后期间还会吐掉的字」，所以积压见底前速度已回到 96，结尾不是高速戛然而止。
  单帧硬上限 24 字，长帧只按 34ms 计时；工具等结构事件帧不攒吐字额度。
- 队首没吐空，后面的块不会进入 session 状态——**串行由构造保证**。
- 组件（`MessageMarkdownBlocks.tsx` 的 ThinkingBlock / StreamingTextBlock）直接渲染
  session 状态文本，不维护任何落后于状态的影子揭示文本。刚上屏的字按批次淡入（`streamTextFade.tsx`）：
  - 相隔 48ms 内上屏的字并成一批、一个 span，300ms 淡完后并回普通文本，同时只有个位数 span；
  - 进度只由批次的上屏时刻决定，用 Web Animations 的绝对 `startTime` 表达——重挂载、元素被 React
    复用、StrictMode 双调用都只会对齐到同一进度，不会从 0 重播；只动 opacity；
  - 账本按块记在模块级 LRU，只在 layout effect 写；第一次见到的短块从头淡入，长块（首次打开已在跑
    的长消息）与重挂载第一帧里离开期间到达的字直接显示；
  - Streamdown 按插件函数名共用 unified 处理器，所以 rehype 插件必须无状态：它只给文本节点标偏移，
    切分由渲染期组件从 context 读本块计划完成；块内容不变就沿用计划，写完的段落不重渲染；
  - 流结束后渲染器多留一个淡入时长才切到静态渲染（收尾标记随之出现），最后一批字不会被顶成不透明。
  淡入不缓存文字、不延迟文字，也不拥有第二个时钟。

## 执行态平铺与完成态归位

- 消息仍在执行时，thinking 与工具活动不显示外层 disclosure，按 FIFO 的真实顺序平铺；工具卡自身
  的详情交互不受影响。
- 完成后才挂载「已处理 / 思考过程」折叠。刚完成的容器先绘制展开态，再在后续帧收起，保证有真实
  的折叠动画；历史完成消息直接处于稳定折叠态。
- 工具卡入场身份绑定 `sessionId + messageId + toolCallId`。单卡变为归并组、会话切出再进入、完成态
  重新分组都不能重播入场；更新反馈只跟启动、首次进度、完成、失败等语义阶段走，不能跟每条
  progress 文本高频闪烁。

## 思考中途的工具调用如何串行

不需要门控或隐藏，两层机制天然成立：

1. **pacer FIFO**：工具事件排在它前面的思考字符之后，思考字符没吐完，工具卡不会应用；
2. **状态层相邻合并**（`chatStreamTextState.ts` 的 `findMergeableThinkingBlockIndex`）：
   思考增量只续写「紧邻的最后一块」思考块；中间夹了工具卡/正文，后续思考自动在其下方
   新开一块。

于是「思考₁ → 工具卡 → 思考₂」严格按序逐段展开，工具卡出现的位置就是它在流里的真实位置。
tool-progress / tool-result 对已有卡片的原位状态更新同样走 FIFO，不破坏文本流。

## 否决清单（别再犯）

- **不要在组件层再加任何"逐字揭示 / 影子 visibleText"层**。2026-07 删掉的
  `useStreamingRevealDisplayText`（12ms/步，83–5333 字/秒）追不上 pacer 的 960–9600 字/秒，
  思考块动画积压落后，下方正文/工具卡各自开新打字机，就是"思考和下面内容并行打字"的根因
  （跨服务商复现，因为整条链路在 renderer）。
- 调打字手感只改 `DefaultStreamPaceTuning`（一处生效），不要在组件层限速。
- 不要重新引入按帧固定字数、按积压直接扩大单帧 chunk（速度只能经弹簧平滑变化）、长帧 catch-up
  或 hard-cap 整批排空；这些都会让速度重新依赖刷新率/主线程负载，并制造“突然冒出一堆”。
- 淡入只能装饰起搏器已经释放的字；禁止用 opacity 队列、延时 state 或组件内文本副本延后显示。
  不要回到「每帧把新字包成一个 CSS 动画 span」：下一帧 span 就被并回文本，动画只活一帧，
  元素一复用还会重播。也不要在 rehype 插件闭包里存块状态（见上：处理器是跨块共用的）。
- 与揭示进度挂钩的门控（`completedThinkingSegmentKeys`、`TextRevealCompletionState`、
  `getStreamingThinkingRevealGateSegmentLimit` 等）已整体删除；"揭示完成"概念如再被需要，
  它等价于「流结束」（`!isStreaming`）。
