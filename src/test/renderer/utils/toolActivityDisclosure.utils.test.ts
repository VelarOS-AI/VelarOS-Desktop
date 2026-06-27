/**
 * @test-meta
 * title: 工具调用折叠状态
 * summary: 渲染层 · 工具调用入口：验证工具调用发起时自动展开，处理完成后自动折叠，历史恢复保持初始折叠。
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

test('assistant live tool activity group stays expanded for the whole run via isStreaming', () => {
  const segmentsSource = readFileSync(AssistantMessageSegmentsSourcePath, 'utf8')

  // 实时活动组用 isStreaming（整轮 run 级信号）驱动展开/收起：整轮执行期间稳定展开、不随单个工具
  // 起止反复收展；run 结束（isStreaming=false）才折叠。重载历史 isStreaming=false → 默认折叠。
  assert.match(
    segmentsSource,
    /<ToolActivityDisclosure[\s\S]*?key=\{segment\.key\}[\s\S]*?blocks=\{segment\.blocks\}[\s\S]*?defaultExpanded=\{isStreaming\}[\s\S]*?isRunning=\{isStreaming\}[\s\S]*?>/u
  )
  assert.doesNotMatch(segmentsSource, /defaultExpanded=\{true\}/u)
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

test('processed activity disclosures ignore stale running tool flags', () => {
  const segmentsSource = readFileSync(AssistantMessageSegmentsSourcePath, 'utf8')

  const processedDisclosureCount = [
    ...segmentsSource.matchAll(
      /<ToolActivityDisclosure[\s\S]*?label=\{getProcessedActivityDisclosureLabel\([\s\S]*?\)\}[\s\S]*?isRunning=\{false\}[\s\S]*?>/gu
    ),
  ].length

  assert.equal(processedDisclosureCount, 2)
})

test('processed activity disclosures animate the just-finished collapse without affecting restored history', () => {
  const segmentsSource = readFileSync(AssistantMessageSegmentsSourcePath, 'utf8')
  const activitySource = readFileSync(MessageToolActivitySourcePath, 'utf8')

  assert.match(
    segmentsSource,
    /const shouldAutoCollapseProcessedActivity =\s*!isStreaming && recentlyStreamingMessageIdRef\.current === messageId/u
  )
  assert.match(
    segmentsSource,
    /autoCollapseOnMount=\{shouldAutoCollapseProcessedActivity\}/u
  )
  assert.match(activitySource, /autoCollapseOnMount/u)
  // autoCollapseOnMount 不再参与初始展开：刚结束的「已处理」组直接初始折叠，不再「先展开再收起」闪一下。
  assert.doesNotMatch(
    activitySource,
    /const shouldInitiallyExpand = defaultExpanded \|\| hasRunningTool \|\| autoCollapseOnMount/u
  )
  assert.match(activitySource, /const shouldInitiallyExpand = defaultExpanded \|\| hasRunningTool/u)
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
