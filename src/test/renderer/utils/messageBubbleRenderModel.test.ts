/**
 * @test-meta
 * title: 气泡渲染模型
 * summary: 渲染层 · 工具函数：验证气泡渲染模型的核心行为与回归场景。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

import type { ChatMessage, ContentBlock, ToolCallBlock } from '@velaros/core/types'

import {
  areRunMarkersEqual,
  buildMessageRenderSegments,
  getAssistantResponseDurationMs,
  getProcessedActivityDisclosureLabel,
  getProcessedActivitySummaryBoundaryIndex,
  getStreamingTextSegmentKey,
  getStreamingThinkingRevealGateSegmentLimit,
  getVisibleMessageBlocks,
  hasStartedTextAfterSegment,
  hasStartedThinkingAfterSegment,
  hasStartedToolActivityAfterSegment,
  hasVisibleSegmentContent,
  hasVisibleTextSegment,
  messageSegmentHasSupersededPlanUpdate,
  shouldAutoCollapseThinkingSegment,
  shouldCollapseActivityGroupSegment,
  shouldShowAssistantGeneratedArtifacts,
  shouldUseProcessedActivitySummaryBoundary,
} from '../../../renderer/src/components/chat/conversation/models/messageBubbleRenderModel'
import type { ChatMessageRunMarker } from '../../../renderer/src/hooks/chat'
import {
  buildToolRenderSegments,
  isToolActivitySummaryExcludedToolCall,
  type ToolActivitySummaryExclusionPredicate,
} from '../../../renderer/src/utils/tool/toolCallRenderGrouping.utils'

const TestDir = dirname(fileURLToPath(import.meta.url))
const MessageBubbleRenderModelSourcePath = resolve(
  TestDir,
  '../../../renderer/src/components/chat/conversation/models/messageBubbleRenderModel.ts'
)
const MessageBubbleSourcePath = resolve(
  TestDir,
  '../../../renderer/src/components/chat/conversation/bubbles/MessageBubble.tsx'
)
const AssistantMessageSegmentsSourcePath = resolve(
  TestDir,
  '../../../renderer/src/components/chat/conversation/bubbles/AssistantMessageSegments.tsx'
)
const MessageContentBlockSourcePath = resolve(
  TestDir,
  '../../../renderer/src/components/chat/conversation/markdown/MessageContentBlock.tsx'
)
const MessageMarkdownBlocksSourcePath = resolve(
  TestDir,
  '../../../renderer/src/components/chat/conversation/markdown/MessageMarkdownBlocks.tsx'
)

function createToolBlock(
  toolName: string,
  id: string,
  overrides: Partial<ToolCallBlock> = {}
): ToolCallBlock {
  return {
    type: 'tool-call',
    toolCallId: id,
    toolName,
    args: {},
    ...overrides,
  }
}

function createLatestPlanPredicate(
  latestPlanUpdateToolCallId: string
): ToolActivitySummaryExclusionPredicate {
  return (block) => {
    if (block.toolName === 'update_plan') return block.toolCallId === latestPlanUpdateToolCallId

    return isToolActivitySummaryExcludedToolCall(block)
  }
}

test('streaming text segment key scans from the tail without reverse cloning', () => {
  const segments = buildToolRenderSegments([
    createToolBlock('read_file', 'read-1'),
    {
      type: 'workspace-auto-approval',
      notice: {
        id: 'workspace-auto-approval:add:/repo:1',
        path: '/repo',
        reason: 'Use this project.',
        action: 'add',
        message: '已允许加入工作区。',
        approvedAt: 1,
      },
    },
    {
      type: 'text',
      text: 'Streaming answer',
    },
  ])
  const source = readFileSync(MessageBubbleRenderModelSourcePath, 'utf8')

  assert.equal(getStreamingTextSegmentKey(segments), 'text:2')
  assert.equal(/\[\s*\.\.\.segments\s*\]\.reverse\(\)\.find/u.test(source), false)
})

test('post-segment visibility checks scan without slice cloning', () => {
  const messageSegments = buildMessageRenderSegments(
    buildToolRenderSegments([
      {
        type: 'thinking',
        text: 'Planning.',
      },
      createToolBlock('read_file', 'read-1'),
      {
        type: 'text',
        text: 'Done.',
      },
    ])
  )
  const source = readFileSync(MessageBubbleRenderModelSourcePath, 'utf8')

  assert.equal(hasStartedToolActivityAfterSegment(messageSegments, 0), true)
  assert.equal(hasStartedTextAfterSegment(messageSegments, 1), true)
  assert.equal(hasStartedThinkingAfterSegment(messageSegments, 0), false)
  assert.equal(/segments\.slice\(index \+ 1\)\.some/u.test(source), false)
})

test('message bubble memo keeps unrelated rows out of plan index churn', () => {
  const source = readFileSync(MessageBubbleSourcePath, 'utf8')

  assert.match(source, /function arePlanToolRenderPropsEqual/u)
  assert.match(source, /hasPlanToolBlock/u)
  assert.match(source, /arePlanToolRenderPropsEqual\(prev,\s*next\)/u)
  assert.match(source, /function areToolVisibilityPropsEqual/u)
  assert.match(source, /hasGoalToolBlock/u)
  assert.match(source, /areToolVisibilityPropsEqual\(prev,\s*next\)/u)
  assert.match(source, /function areToolSlotRenderPropsEqual/u)
  assert.match(source, /hasWorkerThreadAnchorToolBlock/u)
  assert.match(source, /areToolSlotRenderPropsEqual\(prev,\s*next\)/u)

  const comparatorBody =
    source.match(
      /function areMessageBubblePropsEqual[\s\S]*?\n\}\n\nexport const MessageBubble/u
    )?.[0] ?? ''

  assert.doesNotMatch(
    comparatorBody,
    /prev\.planUpdateIndexByToolCallId === next\.planUpdateIndexByToolCallId/u
  )
  assert.doesNotMatch(
    comparatorBody,
    /prev\.latestPlanUpdateToolCallId === next\.latestPlanUpdateToolCallId/u
  )
  assert.doesNotMatch(comparatorBody, /prev\.hidePlanToolBlocks === next\.hidePlanToolBlocks/u)
  assert.doesNotMatch(comparatorBody, /prev\.hideGoalToolBlocks === next\.hideGoalToolBlocks/u)
  assert.doesNotMatch(
    comparatorBody,
    /prev\.renderAfterToolCall === next\.renderAfterToolCall/u
  )
})

test('message render segments fold superseded plan updates and leave the latest plan visible', () => {
  const latestPlanUpdateToolCallId = 'plan-2'
  const isToolActivitySummaryExcludedToolCall = createLatestPlanPredicate(
    latestPlanUpdateToolCallId
  )
  const blocks: ContentBlock[] = [
    createToolBlock('update_plan', 'plan-1'),
    createToolBlock('read_file', 'read-1'),
    createToolBlock('update_plan', 'plan-2'),
  ]
  const toolSegments = buildToolRenderSegments(blocks, undefined, {
    isToolActivitySummaryExcludedToolCall,
  })
  const messageSegments = buildMessageRenderSegments(toolSegments, {
    isToolActivitySummaryExcludedToolCall,
  })

  assert.equal(messageSegments.length, 2)
  assert.equal(messageSegments[0]?.kind, 'activity-group')
  assert.deepEqual(
    messageSegments[0]?.kind === 'activity-group'
      ? messageSegments[0].blocks.map((block) => block.toolCallId)
      : [],
    ['plan-1', 'read-1']
  )
  assert.equal(messageSegments[1]?.kind, 'segment')
  assert.equal(
    messageSegments[1]?.kind === 'segment' &&
      messageSegments[1].segment.kind === 'block' &&
      messageSegments[1].segment.block.type === 'tool-call'
      ? messageSegments[1].segment.block.toolCallId
      : null,
    latestPlanUpdateToolCallId
  )
  assert.equal(
    messageSegmentHasSupersededPlanUpdate(messageSegments[0], latestPlanUpdateToolCallId),
    true
  )
  assert.equal(
    messageSegmentHasSupersededPlanUpdate(messageSegments[1], latestPlanUpdateToolCallId),
    false
  )
})

test('visible message blocks can hide active goal state tools while docked', () => {
  const message: ChatMessage = {
    id: 'assistant-goal',
    role: 'assistant',
    blocks: [
      createToolBlock('create_goal', 'goal-1', {
        result: {
          status: 'active',
          goal: { objective: '完成目标模式顶部卡片', status: 'active' },
        },
      }),
      createToolBlock('read_file', 'read-1'),
    ],
    timestamp: 1,
  }

  assert.deepEqual(
    getVisibleMessageBlocks(message, true, { hideGoalToolBlocks: true })
      .filter((block) => block.type === 'tool-call')
      .map((block) => block.toolName),
    ['read_file']
  )
  assert.deepEqual(
    getVisibleMessageBlocks(message, true)
      .filter((block) => block.type === 'tool-call')
      .map((block) => block.toolName),
    ['create_goal', 'read_file']
  )
})

test('thinking segments do not collapse just because visible text starts before final processed boundary', () => {
  const blocks: ContentBlock[] = [
    {
      type: 'thinking',
      text: 'Collecting context.',
    },
    {
      type: 'text',
      text: 'Here is the answer.',
    },
  ]
  const messageSegments = buildMessageRenderSegments(buildToolRenderSegments(blocks))

  assert.equal(shouldAutoCollapseThinkingSegment(messageSegments, 0, true), false)
  assert.equal(shouldAutoCollapseThinkingSegment(messageSegments, 0, false), false)
})

test('thinking segments do not collapse just because streaming finishes before final processed boundary', () => {
  const blocks: ContentBlock[] = [
    {
      type: 'thinking',
      text: 'Collecting context.',
    },
  ]
  const messageSegments = buildMessageRenderSegments(buildToolRenderSegments(blocks))

  assert.equal(shouldAutoCollapseThinkingSegment(messageSegments, 0, true), false)
  assert.equal(shouldAutoCollapseThinkingSegment(messageSegments, 0, false), false)
})

test('thinking segments do not collapse just because tool activity starts before final processed boundary', () => {
  const blocks: ContentBlock[] = [
    {
      type: 'thinking',
      text: 'Collecting context.',
    },
    createToolBlock('read_file', 'read-1'),
  ]
  const messageSegments = buildMessageRenderSegments(buildToolRenderSegments(blocks))

  assert.equal(shouldAutoCollapseThinkingSegment(messageSegments, 0, true), false)
  assert.equal(shouldAutoCollapseThinkingSegment(messageSegments, 0, false), false)
})

test('tool activity suffix detection still sees later thinking without collapsing', () => {
  const blocks: ContentBlock[] = [
    createToolBlock('read_file', 'read-1'),
    {
      type: 'thinking',
      text: 'Reviewing tool output.',
    },
  ]
  const messageSegments = buildMessageRenderSegments(buildToolRenderSegments(blocks))

  assert.equal(hasStartedThinkingAfterSegment(messageSegments, 0), true)
})

test('running multi-tool activity stays inline before final processed boundary', () => {
  const blocks: ContentBlock[] = [
    {
      type: 'thinking',
      text: 'Collecting context.',
    },
    createToolBlock('read_file', 'read-1', { isRunning: true }),
    createToolBlock('run_command', 'run-1', { isRunning: true }),
  ]
  const messageSegments = buildMessageRenderSegments(buildToolRenderSegments(blocks))

  assert.equal(messageSegments[1]?.kind, 'activity-group')
  assert.equal(shouldCollapseActivityGroupSegment(messageSegments, 1, true), false)
  assert.equal(shouldCollapseActivityGroupSegment(messageSegments, 1, false), false)
})

test('completed multi-tool activity stays inline before final processed boundary', () => {
  const blocks: ContentBlock[] = [
    {
      type: 'thinking',
      text: 'Collecting context.',
    },
    createToolBlock('read_file', 'read-1'),
    createToolBlock('run_command', 'run-1'),
  ]
  const messageSegments = buildMessageRenderSegments(buildToolRenderSegments(blocks))

  assert.equal(messageSegments[1]?.kind, 'activity-group')
  assert.equal(shouldCollapseActivityGroupSegment(messageSegments, 1, true), false)
  assert.equal(shouldCollapseActivityGroupSegment(messageSegments, 1, false), false)
})

test('single current running tool activity stays inline while streaming', () => {
  const blocks: ContentBlock[] = [
    {
      type: 'thinking',
      text: 'Collecting context.',
    },
    createToolBlock('read_file', 'read-1', { isRunning: true }),
  ]
  const messageSegments = buildMessageRenderSegments(buildToolRenderSegments(blocks))

  assert.equal(messageSegments[1]?.kind, 'activity-group')
  assert.equal(shouldCollapseActivityGroupSegment(messageSegments, 1, true), false)
})

test('assistant response duration spans user send to run completion', () => {
  assert.equal(
    getAssistantResponseDurationMs({
      questionMessage: { timestamp: 1_000 },
      runMarker: { status: 'completed', timestamp: 24_500 },
    }),
    23_500
  )
  assert.equal(
    getAssistantResponseDurationMs({
      questionMessage: { timestamp: 1_000 },
      runMarker: { status: 'awaiting-input', timestamp: 24_500 },
    }),
    null
  )
  assert.equal(
    getAssistantResponseDurationMs({
      questionMessage: { timestamp: 1_000 },
      runMarker: { status: 'completed', timestamp: 24_500 },
      isStreaming: true,
    }),
    null
  )
})

test('processed activity disclosure label uses response duration when available', () => {
  const blocks = [
    createToolBlock('read_file', 'read-1', {
      startedAt: 1000,
      finishedAt: 1023,
    }),
  ]

  assert.equal(
    getProcessedActivityDisclosureLabel(blocks, 'zh-CN', {
      responseDurationMs: 23_500,
    }),
    '已处理 24秒'
  )
  assert.equal(getProcessedActivityDisclosureLabel(blocks, 'zh-CN'), '已处理')
  assert.equal(getProcessedActivityDisclosureLabel([], 'zh-CN'), '已处理')
  assert.equal(
    getProcessedActivityDisclosureLabel(
      [createToolBlock('read_file', 'read-1', { isRunning: true })],
      'zh-CN'
    ),
    '已处理'
  )
})

test('processed activity disclosure label uses goal completion summary when present', () => {
  const blocks = [
    createToolBlock('read_file', 'read-1', {
      startedAt: 1000,
      finishedAt: 2500,
    }),
  ]

  assert.equal(
    getProcessedActivityDisclosureLabel(blocks, 'zh-CN', {
      goalCompletionSummary: {
        durationMs: 93_000,
        totalTokens: 12_345,
        costUsd: 0.0789,
      },
    }),
    '已完成目标 · 用时 1分33秒 · 12,345 tokens · ¥0.539'
  )
})

test('visible text detection identifies final assistant summaries', () => {
  const messageSegments = buildMessageRenderSegments(
    buildToolRenderSegments([
      createToolBlock('read_file', 'read-1'),
      {
        type: 'text',
        text: 'Done.',
      },
    ])
  )

  assert.equal(hasVisibleTextSegment(messageSegments), true)
})

test('processed activity boundary only exists when the last visible segment is summary text', () => {
  const completedMessageSegments = buildMessageRenderSegments(
    buildToolRenderSegments([
      createToolBlock('read_file', 'read-1'),
      {
        type: 'text',
        text: 'Done.',
      },
    ])
  )
  const waitingForActionSegments = buildMessageRenderSegments(
    buildToolRenderSegments([
      createToolBlock('read_file', 'read-1'),
      {
        type: 'text',
        text: 'Need confirmation.',
      },
      {
        type: 'user-action-card',
        card: {
          id: 'card-1',
          createdAt: 1,
          title: '等待确认',
          description: '需要切换项目根目录。',
          tone: 'warning',
          icon: 'workspace',
          blocking: true,
          actions: [],
        },
      },
    ])
  )

  assert.equal(getProcessedActivitySummaryBoundaryIndex(completedMessageSegments), 1)
  assert.equal(getProcessedActivitySummaryBoundaryIndex(waitingForActionSegments), -1)
})

test('processed activity boundary uses completed run marker as the stable finish signal', () => {
  assert.equal(shouldUseProcessedActivitySummaryBoundary({ isStreaming: true }), false)
  assert.equal(shouldUseProcessedActivitySummaryBoundary({ isStreaming: false }), false)
  assert.equal(
    shouldUseProcessedActivitySummaryBoundary({
      isStreaming: false,
      runMarker: { status: 'awaiting-confirmation', turnKind: null },
    }),
    false
  )
  assert.equal(
    shouldUseProcessedActivitySummaryBoundary({
      isStreaming: false,
      runMarker: { status: 'awaiting-input', turnKind: null },
    }),
    false
  )
  assert.equal(
    shouldUseProcessedActivitySummaryBoundary({
      isStreaming: false,
      runMarker: { status: 'completed', turnKind: null },
    }),
    true
  )
  assert.equal(
    shouldUseProcessedActivitySummaryBoundary({
      isStreaming: false,
      runMarker: { status: 'completed', turnKind: 'turn' },
    }),
    true
  )
  assert.equal(
    shouldUseProcessedActivitySummaryBoundary({
      isStreaming: false,
      runMarker: { status: 'completed', turnKind: 'totalTurns' },
    }),
    true
  )
})

test('assistant generated artifacts wait for a completed run marker while streaming', () => {
  assert.equal(
    shouldShowAssistantGeneratedArtifacts({
      isStreaming: true,
      runMarker: { status: 'completed' },
    }),
    false
  )
  assert.equal(
    shouldShowAssistantGeneratedArtifacts({
      isStreaming: false,
      runMarker: { status: 'awaiting-input' },
    }),
    false
  )
  assert.equal(
    shouldShowAssistantGeneratedArtifacts({
      isStreaming: false,
      runMarker: { status: 'awaiting-confirmation' },
    }),
    false
  )
  assert.equal(
    shouldShowAssistantGeneratedArtifacts({
      isStreaming: false,
      runMarker: { status: 'failed' },
    }),
    false
  )
  assert.equal(
    shouldShowAssistantGeneratedArtifacts({
      isStreaming: false,
      runMarker: { status: 'aborted' },
    }),
    false
  )
  assert.equal(
    shouldShowAssistantGeneratedArtifacts({
      isStreaming: false,
      runMarker: { status: 'completed' },
    }),
    true
  )
  assert.equal(
    shouldShowAssistantGeneratedArtifacts({
      isStreaming: false,
      runMarker: null,
    }),
    true
  )
})

test('run marker equality observes workspace checkpoint diff state', () => {
  const marker = {
    messageId: 'assistant-1',
    status: 'completed',
    detail: null,
    turnCount: 1,
    turnKind: 'turn',
    goalMode: false,
    timestamp: 1_000,
  } satisfies ChatMessageRunMarker

  assert.equal(
    areRunMarkersEqual(marker, {
      ...marker,
      workspaceCheckpointDiff: {
        capturedAt: 1_100,
        changes: [],
        failedRoots: [],
        error: null,
      },
    }),
    false
  )
})

test('streaming processed activity boundary tolerates trailing tool activity after answer text', () => {
  const messageSegments = buildMessageRenderSegments(
    buildToolRenderSegments([
      createToolBlock('read_file', 'read-1'),
      {
        type: 'text',
        text: 'I found the relevant code.',
      },
      createToolBlock('run_command', 'run-1', { isRunning: true }),
    ])
  )
  const waitingForActionSegments = buildMessageRenderSegments(
    buildToolRenderSegments([
      createToolBlock('read_file', 'read-1'),
      {
        type: 'text',
        text: 'Need confirmation.',
      },
      {
        type: 'user-action-card',
        card: {
          id: 'card-1',
          createdAt: 1,
          title: '等待确认',
          description: '需要切换项目根目录。',
          tone: 'warning',
          icon: 'workspace',
          blocking: true,
          actions: [],
        },
      },
    ])
  )

  assert.equal(getProcessedActivitySummaryBoundaryIndex(messageSegments), -1)
  assert.equal(
    getProcessedActivitySummaryBoundaryIndex(messageSegments, {
      allowTrailingActivity: true,
    }),
    1
  )
  assert.equal(
    getProcessedActivitySummaryBoundaryIndex(waitingForActionSegments, {
      allowTrailingActivity: true,
    }),
    -1
  )
})

test('streaming messages do not use the final processed activity boundary signal', () => {
  const source = readFileSync(AssistantMessageSegmentsSourcePath, 'utf8')

  assert.doesNotMatch(source, /allowTrailingActivity:\s*isStreaming/u)
})

test('streaming thinking reveal gates later tool and text segments until it catches up', () => {
  const messageSegments = buildMessageRenderSegments(
    buildToolRenderSegments([
      {
        type: 'thinking',
        text: '检查上下文。',
      },
      createToolBlock('read_file', 'read-1', { isRunning: true }),
      {
        type: 'text',
        text: '我找到了相关文件。',
      },
    ])
  )

  assert.equal(
    getStreamingThinkingRevealGateSegmentLimit(messageSegments, {
      isStreaming: true,
      completedThinkingSegmentKeys: new Set(),
    }),
    1
  )
  assert.equal(
    getStreamingThinkingRevealGateSegmentLimit(messageSegments, {
      isStreaming: true,
      completedThinkingSegmentKeys: new Set(['thinking:0']),
    }),
    messageSegments.length
  )
  assert.equal(
    getStreamingThinkingRevealGateSegmentLimit(messageSegments, {
      isStreaming: false,
      completedThinkingSegmentKeys: new Set(),
    }),
    messageSegments.length
  )
})

test('assistant segment renderer wires streaming thinking reveal completion into the gate', () => {
  const assistantSegmentsSource = readFileSync(AssistantMessageSegmentsSourcePath, 'utf8')
  const contentBlockSource = readFileSync(MessageContentBlockSourcePath, 'utf8')
  const markdownBlocksSource = readFileSync(MessageMarkdownBlocksSourcePath, 'utf8')

  assert.match(assistantSegmentsSource, /getStreamingThinkingRevealGateSegmentLimit/u)
  assert.match(assistantSegmentsSource, /completedStreamingThinkingSegmentKeys/u)
  assert.match(assistantSegmentsSource, /visibleMessageRenderSegments/u)
  assert.match(assistantSegmentsSource, /onStreamingThinkingRevealStateChange/u)
  assert.match(
    assistantSegmentsSource,
    /if\s*\(isStreaming && messageSegmentStartsThinking\(segment\)\)\s*return false/u
  )
  assert.match(contentBlockSource, /onStreamingThinkingRevealStateChange/u)
  assert.match(markdownBlocksSource, /visibleDisplayText === displayText/u)
})

test('processed activity boundary folds all prior content before the final summary', () => {
  const messageSegments = buildMessageRenderSegments(
    buildToolRenderSegments([
      createToolBlock('read_file', 'read-1'),
      {
        type: 'text',
        text: 'I found the likely issue.',
      },
      createToolBlock('run_command', 'run-1'),
      {
        type: 'text',
        text: 'The fix is ready.',
      },
    ])
  )

  assert.equal(
    getProcessedActivitySummaryBoundaryIndex(messageSegments, {
      allowTrailingActivity: true,
    }),
    3
  )
})

test('assistant segments gate processed activity boundary behind the completed run signal', () => {
  const source = readFileSync(AssistantMessageSegmentsSourcePath, 'utf8')

  assert.match(source, /shouldUseProcessedActivitySummaryBoundary\(\{\s*isStreaming,\s*runMarker,/u)
  assert.doesNotMatch(source, /hasFinalSummaryText:\s*hasStableFinalSummaryText/u)
})

test('unknown persisted structured blocks are not treated as visible text', () => {
  const legacyBlock = {
    type: 'plugin-enable-suggestion',
    suggestion: { id: 'legacy' },
  } as any

  assert.equal(
    hasVisibleSegmentContent({
      kind: 'block',
      block: legacyBlock,
      key: 'legacy',
    }),
    false
  )
})

test('blocking user action cards suppress stale assistant prose in the same message', () => {
  const message: ChatMessage = {
    id: 'msg-user-action-card',
    role: 'assistant',
    blocks: [
      {
        type: 'user-action-card',
        card: {
          id: 'user-action-card:browser',
          title: '需要开启浏览器插件',
          description: '打开 B 站需要 Browser Use 插件支持。',
          tone: 'warning',
          icon: 'plugin',
          blocking: true,
          actions: [
            {
              kind: 'enable_prompt_features',
              label: '开启插件',
              icon: 'plugin',
              promptFeatures: ['browser'],
            },
          ],
          createdAt: 1,
        },
      },
      {
        type: 'text',
        text: '请先开启浏览器插件，开启后我会立即为你打开 B 站。',
      },
    ],
    timestamp: 1,
  }

  const pendingVisibleBlocks = getVisibleMessageBlocks(message, false, {
    activeUserActionCardIds: ['user-action-card:browser'],
  })

  assert.equal(pendingVisibleBlocks.length, 1)
  assert.equal(pendingVisibleBlocks[0]?.type, 'user-action-card')

  // 卡片被作答/解除后（不再出现在 activeUserActionCardIds 里），同消息内的后续答复必须照常渲染。
  const resolvedVisibleBlocks = getVisibleMessageBlocks(message, false)

  assert.equal(resolvedVisibleBlocks.length, 2)
  assert.equal(resolvedVisibleBlocks[0]?.type, 'user-action-card')
  assert.equal(resolvedVisibleBlocks[1]?.type, 'text')
})

test('visible message blocks coalesce text split by trailing thinking blocks', () => {
  const message: ChatMessage = {
    id: 'msg-split-text-thinking',
    role: 'assistant',
    blocks: [
      {
        type: 'text',
        text: '当前目标活',
      },
      {
        type: 'thinking',
        text: '检查当前目标状态。',
      },
      {
        type: 'text',
        text: '跃，s2 还在进行中。',
      },
    ],
    timestamp: 1,
  }

  const visibleBlocks = getVisibleMessageBlocks(message, true)

  assert.deepEqual(
    visibleBlocks.map((block) => block.type),
    ['text', 'thinking']
  )
  assert.equal(
    visibleBlocks[0]?.type === 'text' ? visibleBlocks[0].text : null,
    '当前目标活跃，s2 还在进行中。'
  )
})

test('visible message blocks do not coalesce text across tool calls', () => {
  const message: ChatMessage = {
    id: 'msg-text-tool-text',
    role: 'assistant',
    blocks: [
      {
        type: 'text',
        text: '先检查 scratch。',
      },
      createToolBlock('run_command', 'run-1'),
      {
        type: 'text',
        text: 'scratch 目录已创建。',
      },
    ],
    timestamp: 1,
  }

  const visibleBlocks = getVisibleMessageBlocks(message, true)

  assert.deepEqual(
    visibleBlocks.map((block) => block.type),
    ['text', 'tool-call', 'text']
  )
})

test('visible message blocks do not coalesce text with different tones', () => {
  const message: ChatMessage = {
    id: 'msg-text-thinking-error-text',
    role: 'assistant',
    blocks: [
      {
        type: 'text',
        text: '普通正文。',
      },
      {
        type: 'thinking',
        text: '检查错误。',
      },
      {
        type: 'text',
        text: '出错了。',
        tone: 'error',
      },
    ],
    timestamp: 1,
  }

  const visibleBlocks = getVisibleMessageBlocks(message, true)

  assert.deepEqual(
    visibleBlocks.map((block) => block.type),
    ['text', 'thinking', 'text']
  )
})
