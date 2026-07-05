/**
 * @test-meta
 * title: 聊天 Streamdown 块样式
 * summary: 渲染层 · 聊天：验证消息 markdown 对 Streamdown 块级节点有稳定局部覆盖。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const MessageBubbleStylesPath = resolve(
  TestDir,
  '../../../renderer/src/styles/components/chat/conversation/bubbles/MessageBubble.module.css'
)
const MessageBubbleActionsPath = resolve(
  TestDir,
  '../../../renderer/src/components/chat/conversation/actions/MessageBubbleActions.tsx'
)
const MessageMarkdownBlocksPath = resolve(
  TestDir,
  '../../../renderer/src/components/chat/conversation/markdown/MessageMarkdownBlocks.tsx'
)
const MessageContentBlockPath = resolve(
  TestDir,
  '../../../renderer/src/components/chat/conversation/markdown/MessageContentBlock.tsx'
)
const AssistantMessageSegmentsPath = resolve(
  TestDir,
  '../../../renderer/src/components/chat/conversation/bubbles/AssistantMessageSegments.tsx'
)
const AssistantMessageBubblePath = resolve(
  TestDir,
  '../../../renderer/src/components/chat/conversation/bubbles/AssistantMessageBubble.tsx'
)
const MessageStatusMarkerPath = resolve(
  TestDir,
  '../../../renderer/src/components/chat/conversation/bubbles/MessageStatusMarker.tsx'
)
const ProductStylesPath = resolve(
  TestDir,
  '../../../../packages/ui/src/styles/components/product.css'
)
const CompactToolRowPath = resolve(
  TestDir,
  '../../../../packages/ui/src/product/layout/CompactToolRow.tsx'
)
const ToolDisclosureCardPath = resolve(
  TestDir,
  '../../../../packages/ui/src/product/layout/ToolDisclosureCard.tsx'
)
const DefaultToolRenderPath = resolve(
  TestDir,
  '../../../renderer/src/components/debug/toolRenders/DefaultToolRender.section.tsx'
)
const MessageToolActivityPath = resolve(
  TestDir,
  '../../../renderer/src/components/chat/conversation/tools/MessageToolActivity.tsx'
)

function readMessageBubbleStyles(): string {
  return readFileSync(MessageBubbleStylesPath, 'utf8')
}

function readMessageBubbleActionsSource(): string {
  return readFileSync(MessageBubbleActionsPath, 'utf8')
}

function readMessageMarkdownBlocksSource(): string {
  return readFileSync(MessageMarkdownBlocksPath, 'utf8')
}

function readMessageContentBlockSource(): string {
  return readFileSync(MessageContentBlockPath, 'utf8')
}

function readAssistantMessageSegmentsSource(): string {
  return readFileSync(AssistantMessageSegmentsPath, 'utf8')
}

function readAssistantMessageBubbleSource(): string {
  return readFileSync(AssistantMessageBubblePath, 'utf8')
}

function readMessageStatusMarkerSource(): string {
  return readFileSync(MessageStatusMarkerPath, 'utf8')
}

function readProductStyles(): string {
  return readFileSync(ProductStylesPath, 'utf8')
}

function readCompactToolRowSource(): string {
  return readFileSync(CompactToolRowPath, 'utf8')
}

function readToolDisclosureCardSource(): string {
  return readFileSync(ToolDisclosureCardPath, 'utf8')
}

function readDefaultToolRenderSource(): string {
  return readFileSync(DefaultToolRenderPath, 'utf8')
}

function readMessageToolActivitySource(): string {
  return readFileSync(MessageToolActivityPath, 'utf8')
}

function extractCssRuleBlock(styles: string, selector: string): string {
  const start = styles.indexOf(selector)
  assert.notEqual(start, -1, `expected ${selector} rule block`)

  const braceStart = styles.indexOf('{', start)
  assert.notEqual(braceStart, -1, `expected ${selector} opening brace`)

  let depth = 0
  for (let index = braceStart; index < styles.length; index += 1) {
    const char = styles[index]
    if (char === '{') depth += 1
    if (char === '}') {
      depth -= 1
      if (depth === 0) return styles.slice(start, index + 1)
    }
  }

  throw new Error(`unterminated ${selector} rule block`)
}

function extractExactCssRuleBlock(styles: string, selector: string): string {
  const selectorPattern = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = new RegExp(`(?:^|\\n)${selectorPattern}\\s*\\{`, 'u').exec(styles)
  assert.ok(match?.index !== undefined, `expected exact ${selector} rule block`)

  return extractCssRuleBlock(styles.slice(match.index), selector)
}

function assertHasStreamdownRule(styles: string, nodeName: string): void {
  assert.match(
    styles,
    new RegExp(`data-streamdown=['"]${nodeName}['"]`, 'u'),
    `expected Streamdown ${nodeName} node to be styled`
  )
}

test('user message hover actions align copy and rewind controls', () => {
  const styles = readMessageBubbleStyles()
  const actions = readMessageBubbleActionsSource()
  const userCopySlot = extractCssRuleBlock(styles, '.userCopySlot')
  const userActionButtons = extractCssRuleBlock(userCopySlot, '& :global(.velar-copy-button)')

  assert.match(userCopySlot, /items-center/u)
  assert.match(userActionButtons, /flex-shrink\s*:\s*0/u)
  assert.doesNotMatch(userActionButtons, /width\s*:/u)
  assert.doesNotMatch(userActionButtons, /height\s*:/u)
  assert.match(actions, /MESSAGE_ACTION_ICON_SIZE\s*=\s*'icon-sm'/u)
  assert.match(actions, /MessageCopyButton[\s\S]*size=\{MESSAGE_ACTION_ICON_SIZE\}/u)
  assert.match(actions, /MessageRewindButton[\s\S]*size=\{MESSAGE_ACTION_ICON_SIZE\}/u)
})

test('assistant message footer actions align copy and memory controls', () => {
  const styles = readMessageBubbleStyles()
  const actions = readMessageBubbleActionsSource()
  const assistantCopyFooter = extractCssRuleBlock(styles, '.assistantCopyFooter')
  const assistantActionButtons = extractCssRuleBlock(
    assistantCopyFooter,
    '& :global(.velar-copy-button)'
  )

  assert.match(assistantCopyFooter, /items-center/u)
  assert.match(assistantActionButtons, /flex-shrink\s*:\s*0/u)
  assert.doesNotMatch(assistantActionButtons, /width\s*:/u)
  assert.doesNotMatch(assistantActionButtons, /height\s*:/u)
  assert.match(actions, /MessageMemoryButton[\s\S]*size=\{MESSAGE_ACTION_ICON_SIZE\}/u)
  assert.doesNotMatch(actions, /MessageCreateBranchButton/u)
})

test('copy button sizing defers to icon-sm instead of hard-coded dimensions', () => {
  const productStyles = readProductStyles()

  assert.doesNotMatch(productStyles, /\.velar-copy-button\s*\{[^}]*width\s*:/u)
  assert.doesNotMatch(productStyles, /\.velar-copy-button\s*\{[^}]*height\s*:/u)
})

test('compact tool rows expose full detail only when the detail text is truncated', () => {
  const productStyles = readProductStyles()
  const compactToolRowSource = readCompactToolRowSource()
  const toolDisclosureCardSource = readToolDisclosureCardSource()
  const defaultToolRenderSource = readDefaultToolRenderSource()
  const messageToolActivitySource = readMessageToolActivitySource()
  const messageBubbleStyles = readMessageBubbleStyles()
  const bubbleRule = extractExactCssRuleBlock(productStyles, '.velar-compact-tool-row-detail-bubble')
  const expandedShellRule = extractExactCssRuleBlock(messageBubbleStyles, '.toolActivityBodyShellExpanded')

  assert.match(compactToolRowSource, /const detailRef = useRef<HTMLSpanElement>\(null\)/u)
  assert.match(compactToolRowSource, /scrollWidth > detailNode\.clientWidth/u)
  assert.match(compactToolRowSource, /data-overflowing=\{detailOverflowing \|\| undefined\}/u)
  assert.match(compactToolRowSource, /velar-compact-tool-row-detail-bubble/u)
  assert.doesNotMatch(compactToolRowSource, /title=\{detailTitle\}/u)
  assert.doesNotMatch(toolDisclosureCardSource, /executionDetail/u)
  assert.doesNotMatch(defaultToolRenderSource, /getToolExecutionDetailBubbleText/u)
  assert.doesNotMatch(defaultToolRenderSource, /executionDetail/u)
  assert.doesNotMatch(messageToolActivitySource, /getMergedToolExecutionDetailBubbleText/u)
  assert.doesNotMatch(messageToolActivitySource, /executionDetail:/u)
  assert.match(bubbleRule, /position:\s*absolute/u)
  assert.match(bubbleRule, /bottom:\s*calc\(100% \+ 8px\)/u)
  assert.match(bubbleRule, /box-sizing:\s*border-box/u)
  assert.match(bubbleRule, /max-width:\s*100%/u)
  assert.doesNotMatch(bubbleRule, /100vw/u)
  assert.match(bubbleRule, /background:\s*rgba\(255,\s*255,\s*255,\s*0\.98\)/u)
  assert.match(bubbleRule, /color:\s*var\(--foreground\)/u)
  assert.match(bubbleRule, /opacity:\s*0/u)
  assert.match(expandedShellRule, /overflow:\s*visible/u)
  assert.match(
    messageBubbleStyles,
    /\.toolActivityBodyShellExpanded \.toolActivityBodyFrame\s*\{[^}]*overflow:\s*visible/su
  )
  assert.match(
    productStyles,
    /\.velar-compact-tool-row\[data-overflowing='true'\]:hover > \.velar-compact-tool-row-detail-bubble,[\s\S]*\.velar-compact-tool-row\[data-overflowing='true'\]:focus-within > \.velar-compact-tool-row-detail-bubble/u
  )
  assert.doesNotMatch(productStyles, /velar-tool-disclosure-card:hover > \.velar-compact-tool-row-detail-bubble/u)
})

test('streaming markdown and thinking text use one-shot live reveal without block fade', () => {
  const source = readMessageMarkdownBlocksSource()
  const contentBlockSource = readMessageContentBlockSource()
  const segmentsSource = readAssistantMessageSegmentsSource()
  const styles = readMessageBubbleStyles()

  assert.doesNotMatch(source, /MESSAGE_STREAMDOWN_ANIMATION/u)
  assert.doesNotMatch(source, /animation:\s*'fadeIn'/u)
  assert.match(source, /isAnimating=\{false\}/u)
  assert.match(source, /animated=\{false\}/u)
  assert.doesNotMatch(source, /\bcaret=/u)
  assert.match(source, /useStreamingRevealDisplayText/u)
  assert.match(source, /useThinkingRevealAnimationOnce/u)
  assert.match(source, /ThinkingRevealAnimatedTextLengthByKey/u)
  assert.match(source, /StreamingRevealInstantTextLengthByKey/u)
  assert.match(source, /useStreamingThinkingAnimationStartIndex/u)
  assert.match(source, /rememberStreamingRevealInstantTextLength\(revealKey,\s*targetText\)/u)
  assert.doesNotMatch(source, /readRememberedStreamingRevealText\(revealKey,\s*targetText\) \?\? targetText/u)
  assert.match(source, /takeNextStreamingRevealText/u)
  assert.match(source, /renderStreamingThinkingText\(visibleDisplayText,\s*animatedTextStartIndex\)/u)
  assert.match(source, /targetStreamdownText\s*=\s*useMemo/)
  assert.match(source, /visibleStreamdownText\s*=\s*useStreamingRevealDisplayText/)
  assert.match(source, /revealKey,\s*rememberVisibleText:\s*animateText/u)
  assert.doesNotMatch(source, /revealKey:\s*block\.tone\s*\?\?\s*'default'/u)
  assert.match(source, /MessageStreamdown[\s\S]*text=\{streamdownText\}/u)
  assert.match(segmentsSource, /recentlyStreamingMessageIdRef/u)
  assert.match(
    segmentsSource,
    /streamingTextRevealSegmentKey=\{\s*segment\.block\.type === 'text' \? segment\.key : undefined\s*\}/u
  )
  assert.match(
    segmentsSource,
    /shouldRevealStreamingText && segment\.key === streamingTextSegmentKey/u
  )
  assert.match(contentBlockSource, /shouldUseLiveTextRenderer/u)
  assert.match(contentBlockSource, /hasRenderedLiveTextRef/u)
  assert.match(contentBlockSource, /if\s*\(useLiveTextRenderer\)\s*\{/u)
  assert.match(contentBlockSource, /const streamingTextRevealKey = /u)
  assert.match(contentBlockSource, /revealKey=\{streamingTextRevealKey\}/u)
  assert.match(contentBlockSource, /animateText=\{isStreaming && animateStreamingText\}/u)
  assert.doesNotMatch(styles, /\.streamingMarkdownChunk\s*\{[\s\S]*streaming-text-block-fade-in/u)
  assert.doesNotMatch(styles, /\.thinkingPlainTextStreaming\s*\{/u)
  assert.match(styles, /\.thinkingPlainTextStreamingChar\s*\{[\s\S]*thinking-text-char-in/u)
  assert.match(styles, /@keyframes\s+thinking-text-char-in[\s\S]*opacity\s*:\s*0/u)
})

test('collapsed activity bodies do not paint retained thinking content', () => {
  const styles = readMessageBubbleStyles()
  const collapsedShell = extractExactCssRuleBlock(styles, '.toolActivityBodyShell')
  const expandedShell = extractExactCssRuleBlock(styles, '.toolActivityBodyShellExpanded')

  assert.match(collapsedShell, /visibility\s*:\s*hidden/u)
  assert.match(expandedShell, /visibility\s*:\s*visible/u)
})

test('chat running tool cards use a light gray background', () => {
  const styles = readMessageBubbleStyles()
  const runningDisclosureCard = extractCssRuleBlock(
    styles,
    ":global(.velar-tool-disclosure-card[data-tone='running'])"
  )
  const runningCompactToolRow = extractCssRuleBlock(
    styles,
    ':global(.velar-compact-tool-row-running)'
  )

  assert.match(runningDisclosureCard, /var\(--foreground-tertiary\)\s+8%/u)
  assert.match(runningCompactToolRow, /var\(--foreground-tertiary\)\s+8%/u)
})

test('processed activity disclosure uses stable segment keys across streaming rerenders', () => {
  const segmentsSource = readAssistantMessageSegmentsSource()

  assert.match(segmentsSource, /processedActivityKey/u)
  assert.doesNotMatch(
    segmentsSource,
    /key=\{`processed-activity:\$\{renderedSegments\.length\}`\}/u
  )
})

test('assistant run status marker renders after bubble content without markdown tail inference', () => {
  const styles = readMessageBubbleStyles()
  const markdownSource = readMessageMarkdownBlocksSource()
  const assistantBubbleSource = readAssistantMessageBubbleSource()
  const statusMarkerSource = readMessageStatusMarkerSource()
  const markdownComponentsSource = readFileSync(
    resolve(
      TestDir,
      '../../../renderer/src/hooks/chat/messages/useMessageMarkdownComponents.tsx'
    ),
    'utf8'
  )

  assert.doesNotMatch(markdownSource, /tailUiSlotRef/u)
  assert.doesNotMatch(markdownComponentsSource, /TailMarkerEligibleTags/u)
  assert.doesNotMatch(markdownComponentsSource, /isTailMarkdownNode/u)
  assert.doesNotMatch(markdownComponentsSource, /\.position/u)
  assert.doesNotMatch(markdownComponentsSource, /\.offset/u)
  assert.doesNotMatch(markdownComponentsSource, /cloneElement\(tailNode/u)
  assert.match(assistantBubbleSource, /lastTextSegmentKey: getLastTextSegmentKey/u)
  assert.match(readAssistantMessageSegmentsSource(), /segment\.key === lastTextSegmentKey/u)
  assert.match(markdownComponentsSource, /TailMarkerCandidateTags/u)
  assert.match(markdownComponentsSource, /markdownTailMarkerSlot/u)
  assert.match(markdownSource, /markdownContentWithTailMarker/u)
  assert.match(markdownSource, /<MessageStatusMarker marker=\{tailMarker\}/u)
  assert.match(statusMarkerSource, /BubbleTooltip/u)
  assert.doesNotMatch(styles, /\.assistantStatusMarkerRow/u)
  assert.doesNotMatch(styles, /\.assistantStatusMarkerFloat/u)
  assert.match(styles, /\.markdownTailMarkerSlot\s*\{[\s\S]*display\s*:\s*none/u)
  assert.match(styles, /markdownTailMarkerSlot\[data-active-tail-marker=['"]true['"]\]/u)
  assert.match(markdownSource, /activateLastMarkdownTailMarkerSlot/u)
  assert.match(styles, /\.statusMarker\s*\{[\s\S]*margin-left\s*:\s*0\.25rem/u)
})

test('chat markdown overrides Streamdown block nodes with compact local styling', () => {
  const styles = readMessageBubbleStyles()

  for (const nodeName of [
    'heading-1',
    'unordered-list',
    'ordered-list',
    'inline-code',
    'code-block',
    'code-block-header',
    'code-block-actions',
    'code-block-copy-button',
    'code-block-body',
    'blockquote',
    'horizontal-rule',
    'table-wrapper',
    'table-header-cell',
    'table-cell',
  ]) {
    assertHasStreamdownRule(styles, nodeName)
  }

  assert.match(styles, /data-streamdown=['"]code-block['"][\s\S]*padding\s*:\s*0\s*!important/u)
  assert.match(styles, /data-streamdown=['"]code-block['"][\s\S]*gap\s*:\s*0\s*!important/u)
  assert.match(styles, /data-streamdown=['"]code-block-header['"][\s\S]*height\s*:\s*[\d.]+rem/u)
  assert.doesNotMatch(
    styles,
    /data-streamdown=['"]code-block-header['"]\]\s*>\s*span\s*\{[^}]*background\s*:/u
  )
  assert.doesNotMatch(
    styles,
    /data-streamdown=['"]code-block-header['"]\]\s*>\s*span\s*\{[^}]*border-radius\s*:\s*999px/u
  )
  assert.match(
    styles,
    /data-streamdown=['"]code-block-actions['"][\s\S]*background\s*:\s*transparent/u
  )
  assert.match(styles, /data-streamdown=['"]code-block-copy-button['"][\s\S]*svg/u)
  assert.match(styles, /pre\s*>\s*code\s*>\s*span[\s\S]*display\s*:\s*block/u)
  assert.match(styles, /:where\(pre\)[\s\S]*white-space\s*:\s*pre/u)
  assert.match(
    styles,
    /data-streamdown=['"]code-block-body['"][\s\S]*white-space\s*:\s*pre/u
  )
  assert.match(
    styles,
    /html\[data-theme=['"]light['"]\][\s\S]*data-streamdown=['"]code-block-body['"][\s\S]*--sdm-c/u
  )
  assert.match(
    styles,
    /html\[data-theme=['"]dark['"]\][\s\S]*data-streamdown=['"]code-block-body['"][\s\S]*--shiki-dark/u
  )
  assert.match(
    styles,
    /data-streamdown=['"]table-wrapper['"][\s\S]*border-radius\s*:\s*var\(--ui-radius-control\)\s*!important/u
  )
  assert.match(
    styles,
    /data-streamdown=['"]table-wrapper['"][\s\S]*box-shadow\s*:[\s\S]*color-mix\(in srgb,\s*var\(--foreground\)\s*4%,\s*transparent\)/u
  )
  assert.match(
    styles,
    /data-streamdown=['"]table-wrapper['"][\s\S]*>\s*:global\(div:not\(\.flex\)\)[\s\S]*padding\s*:\s*0\s*!important/u
  )
  assert.match(
    styles,
    /data-streamdown=['"]table-wrapper['"][\s\S]*>\s*:global\(div\.flex\)[\s\S]*display\s*:\s*none\s*!important/u
  )
  assert.doesNotMatch(
    styles,
    /data-streamdown=['"]table-wrapper['"]\]:hover[\s\S]*opacity\s*:\s*1\s*!important/u
  )
  assert.match(
    styles,
    /data-streamdown=['"]table-wrapper['"]\]\s*tr:hover\s*td[\s\S]*background\s*:\s*color-mix\(in srgb,\s*var\(--secondary\)\s*45%,\s*transparent\)\s*!important/u
  )
  assert.match(
    styles,
    /data-streamdown=['"]table-wrapper['"]\]\s*table[\s\S]*margin\s*:\s*0\s*!important/u
  )
})

test('chat markdown reserves horizontal shadow gutter without changing content width', () => {
  const styles = readMessageBubbleStyles()

  assert.match(styles, /\.markdownContent\s*\{[\s\S]*--markdown-content-shadow-gutter\s*:/u)
  assert.match(
    styles,
    /\.markdownContent\s*\{[\s\S]*margin-inline\s*:\s*calc\(var\(--markdown-content-shadow-gutter\)\s*\*\s*-1\)/u
  )
  assert.match(
    styles,
    /\.markdownContent\s*\{[\s\S]*padding-inline\s*:\s*var\(--markdown-content-shadow-gutter\)/u
  )
})

test('chat markdown exposes file and web link affordance styles', () => {
  const styles = readMessageBubbleStyles()

  assert.match(styles, /\.markdownFileLink/u)
  assert.match(
    styles,
    /\.markdownContent\s*\{[\s\S]*--chat-markdown-file-link\s*:\s*rgb\(var\(--chat-markdown-file-link-rgb\)\)/u
  )
  assert.match(
    styles,
    /\.markdownWebLink[\s\S]*color\s*:\s*var\(--status-blue\)/u
  )
  assert.match(
    styles,
    /\.markdownFileLink[\s\S]*color\s*:\s*var\(--chat-markdown-file-link\)/u
  )
  assert.match(
    styles,
    /\.markdownFileLink[\s\S]*text-decoration\s*:\s*underline/u
  )
  assert.doesNotMatch(
    styles,
    /\.markdownFileLink\s*\{[^}]*background\s*:\s*var\(--background-muted\)/u
  )
  assert.match(styles, /\.markdownWebLinkGroup/u)
  assert.match(styles, /\.markdownExternalOpenButton/u)
  assert.match(styles, /\.markdownExternalOpenIcon/u)
})

test('chat markdown customizes Streamdown inline code without replacing block code renderer', () => {
  const source = readFileSync(
    resolve(
      TestDir,
      '../../../renderer/src/hooks/chat/messages/useMessageMarkdownComponents.tsx'
    ),
    'utf8'
  )

  assert.match(source, /baseMarkdownComponents\.inlineCode\s*=/u)
  assert.doesNotMatch(source, /baseMarkdownComponents\.code\s*=/u)
})
