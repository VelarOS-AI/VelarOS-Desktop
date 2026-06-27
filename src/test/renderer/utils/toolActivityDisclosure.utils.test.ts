/**
 * @test-meta
 * title: 工具调用折叠状态
 * summary: 渲染层 · 工具调用入口：验证工具调用发起时自动展开，处理完成后统一折叠，历史恢复保持初始折叠。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const AssistantMessageSegmentsSourcePath = resolve(
  TestDir,
  '../../../renderer/src/components/chat/conversation/bubbles/AssistantMessageSegments.tsx'
)
const ToolRenderGroupingSourcePath = resolve(
  TestDir,
  '../../../renderer/src/utils/tool/toolCallRenderGrouping.utils.ts'
)
const MessageToolActivitySourcePath = resolve(
  TestDir,
  '../../../renderer/src/components/chat/conversation/tools/MessageToolActivity.tsx'
)
const MessageMarkdownBlocksSourcePath = resolve(
  TestDir,
  '../../../renderer/src/components/chat/conversation/markdown/MessageMarkdownBlocks.tsx'
)
const BrowserScreenshotGroupSourcePath = resolve(
  TestDir,
  '../../../renderer/src/components/chat/conversation/tools/BrowserScreenshotGroup.tsx'
)

test('tool activity disclosure owns running lifecycle state without a detached helper', () => {
  const activitySource = readFileSync(MessageToolActivitySourcePath, 'utf8')

  assert.doesNotMatch(activitySource, /toolActivityDisclosure\.utils/u)
  assert.doesNotMatch(activitySource, /resolveToolActivityDisclosureLifecycle/u)
  assert.doesNotMatch(activitySource, /\bhasFollowingContent\b/u)
  assert.doesNotMatch(activitySource, /userInteractedRef/u)
  assert.match(activitySource, /const shouldInitiallyExpand = defaultExpanded \|\| hasRunningTool/u)
  assert.match(activitySource, /const wasRunning = lastHasRunningToolRef\.current/u)
  assert.match(
    activitySource,
    /if \(hasRunningTool\) \{[\s\S]*if \(!expanded\) setExpanded\(true\)[\s\S]*setContentRequested\(true\)[\s\S]*return/u
  )
  assert.match(
    activitySource,
    /if \(wasRunning && expanded\) \{[\s\S]*setExpanded\(false\)[\s\S]*\}/u
  )
})

test('assistant activity disclosure does not wire following content into delayed auto-collapse', () => {
  const segmentsSource = readFileSync(AssistantMessageSegmentsSourcePath, 'utf8')

  assert.doesNotMatch(segmentsSource, /hasFollowingContent=\{hasFollowingActivityContent\}/u)
})

test('assistant tool activity disclosures derive running state from tool blocks', () => {
  const segmentsSource = readFileSync(AssistantMessageSegmentsSourcePath, 'utf8')

  assert.match(
    segmentsSource,
    /<ToolActivityDisclosure\s+key=\{segment\.key\}\s+blocks=\{segment\.blocks\}\s+defaultExpanded=\{true\}\s*>/u
  )
  assert.doesNotMatch(segmentsSource, /isRunning=\{isStreaming\}/u)
})

test('assistant streaming preloads tool activity details before the first running tool appears', () => {
  const segmentsSource = readFileSync(AssistantMessageSegmentsSourcePath, 'utf8')
  const activitySource = readFileSync(MessageToolActivitySourcePath, 'utf8')

  assert.match(activitySource, /export function preloadToolActivityRenderer/u)
  assert.match(segmentsSource, /preloadToolActivityRenderer/u)
  assert.match(
    segmentsSource,
    /useEffect\(\(\) => \{[\s\S]*if \(!isStreaming\) return[\s\S]*void preloadToolActivityRenderer\(\)[\s\S]*\}, \[isStreaming\]\)/u
  )
})

test('assistant keeps running and completed tool activity groups behind disclosure rows', () => {
  const segmentsSource = readFileSync(AssistantMessageSegmentsSourcePath, 'utf8')

  assert.match(segmentsSource, /function shouldRenderActivityGroupDisclosure/u)
  assert.match(
    segmentsSource,
    /shouldRenderActivityGroupDisclosure\(segment\)[\s\S]*<ToolActivityDisclosure key=\{segment\.key\}/u
  )
  assert.doesNotMatch(
    segmentsSource,
    /shouldCollapseActivityGroupSegment\(segment, shouldCollapseCompletedActivityGroups\)/u
  )
  assert.doesNotMatch(
    segmentsSource,
    /const shouldCollapseCompletedActivityGroups/u
  )
  assert.doesNotMatch(
    segmentsSource,
    /shouldCollapseCompletedActivityGroups\s*=\s*!hasFinalSummaryText &&\s*!mountStreamingStateRef\.current\.hasStreamed/u
  )
  assert.doesNotMatch(segmentsSource, /shouldCollapseCompletedToolActivityGroups/u)
})

test('assistant keeps user interaction cards outside processed activity disclosure after handling', () => {
  const segmentsSource = readFileSync(AssistantMessageSegmentsSourcePath, 'utf8')
  const groupingSource = readFileSync(ToolRenderGroupingSourcePath, 'utf8')

  assert.match(segmentsSource, /shouldRenderOutsideProcessedActivityDisclosure/u)
  assert.match(
    segmentsSource,
    /isToolActivitySummaryExcludedToolCall\(segment\.segment\.block\)/u
  )
  assert.match(groupingSource, /TOOL_ACTIVITY_SUMMARY_INTERACTION_TOOL_NAMES/u)
  assert.doesNotMatch(
    groupingSource,
    /block\.isRunning\s*&&\s*ToolActivitySummaryInteractionToolNameSet\.has/u
  )
})

test('chat disclosure toggles suspend auto-scroll before resizing content', () => {
  const activitySource = readFileSync(MessageToolActivitySourcePath, 'utf8')
  const markdownSource = readFileSync(MessageMarkdownBlocksSourcePath, 'utf8')
  const screenshotSource = readFileSync(BrowserScreenshotGroupSourcePath, 'utf8')

  for (const source of [activitySource, markdownSource, screenshotSource]) {
    assert.match(source, /AutoScrollSuspendEventName/u)
    assert.match(
      source,
      /dispatchEvent\(\s*new Event\(AutoScrollSuspendEventName, \{ bubbles: true \}\)/u
    )
  }
})
