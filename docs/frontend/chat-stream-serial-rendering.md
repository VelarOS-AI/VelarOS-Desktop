# 聊天流式渲染：串行铁律

裁决（2026-07）：聊天流的屏显传播必须**完全串行**——思考、正文、工具卡按到达顺序逐段出现，
上一段没打完，下一段不出现。曾经的「思考揭示中不隐藏下方工具卡」决策已被推翻：它掩盖的
真问题是渲染层存在第二层打字机，而不是"要不要隐藏"。

## 单一起搏权威

屏显节奏只有一个权威：**状态层的 `ChatStreamPacer`**
（`@velaros-ai/ui/conversation` 的 `stream/chatStreamPacer.ts`，该包住 **VelarOS-Platform 单仓**：
`../VelarOS-Platform/packages/ui/src/conversation/stream/chatStreamPacer.ts`）。

- 思考 / 正文 / 工具 / 结构事件归并成单条块 FIFO，按全局 sequence 排序，每帧只吐队首块
  （字符预算见 `streamPaceBudget.ts`，16–160 字符/帧）。
- 队首没吐空，后面的块不会进入 session 状态——**串行由构造保证**。
- 组件（`MessageMarkdownBlocks.tsx` 的 ThinkingBlock / StreamingTextBlock）直接渲染
  session 状态文本，不维护任何落后于状态的影子揭示文本。思考块仅保留"对新追加字符做
  CSS 进场动画"的起点计算（`useStreamingThinkingAnimationStartIndex`），不影响出字时机。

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
- 与揭示进度挂钩的门控（`completedThinkingSegmentKeys`、`TextRevealCompletionState`、
  `getStreamingThinkingRevealGateSegmentLimit` 等）已整体删除；"揭示完成"概念如再被需要，
  它等价于「流结束」（`!isStreaming`）。
