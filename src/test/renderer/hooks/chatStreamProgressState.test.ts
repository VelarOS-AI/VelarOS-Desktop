/**
 * @test-meta
 * title: 聊天流式进度状态
 * summary: 渲染层 · 钩子钩子：聊天流式进度状态的状态流转、副作用与生命周期。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

import type { ChatSession } from '../../../renderer/src/hooks/chat'
import {
  createAssistantTextMessage,
  createSession,
} from '../../../renderer/src/hooks/chat/state/session/chatSessionFactories'
import {
  appendCheckpoint,
  createCheckpointTimeline,
} from '../../../renderer/src/hooks/chat/state/session/conversationCheckpoints.pure'
import { applyDebugPayloadToSession } from '../../../renderer/src/hooks/chat/state/stream/chatStreamDebugState'
import {
  findLastAssistantMessage,
} from '../../../renderer/src/hooks/chat/state/stream/chatStreamRuntime.shared'
import {
  applyStreamEndToSession,
  applyStreamStateToSession,
} from '../../../renderer/src/hooks/chat/state/stream/chatStreamRuntimeState'

const TestDir = dirname(fileURLToPath(import.meta.url))
const ChatStreamRuntimeSourcePath = resolve(
  TestDir,
  '../../../renderer/src/hooks/chat/state/stream/chatStreamRuntime.shared.ts'
)
const ChatStreamingLifecycleSourcePath = resolve(
  TestDir,
  '../../../renderer/src/hooks/chat/runtime/hooks/useChatStreaming/useChatStreamingLifecycle.ts'
)
const ChatStreamingSourcePath = resolve(
  TestDir,
  '../../../renderer/src/hooks/chat/runtime/hooks/useChatStreaming.ts'
)
const ChatStreamingTypingFlushSourcePath = resolve(
  TestDir,
  '../../../renderer/src/hooks/chat/runtime/hooks/useChatStreaming/useChatStreamingTypingFlush.ts'
)

function createRunningSession(id: string): ChatSession {
  const session = createSession(id, 1)

  return {
    ...session,
    messages: [createAssistantTextMessage('Working...')],
    isStreaming: true,
    runtime: {
      ...session.runtime,
      status: 'running',
      teamPhase: 'executing',
      activeTurn: 1,
    },
  }
}

function readFirstText(session: ChatSession, messageIndex: number): Nullable<string> {
  const block = session.messages[messageIndex]?.blocks[0]
  return block?.type === 'text' ? block.text : null
}

function createSessionWithMultipleAssistantMessages(): ChatSession {
  const runningSession = createRunningSession('session-latest-assistant-marker')
  const firstAssistant = {
    ...createAssistantTextMessage('Earlier answer'),
    id: 'assistant-earlier',
    timestamp: 1_000,
  }
  const userMessage = {
    id: 'user-later',
    role: 'user' as const,
    blocks: [],
    timestamp: 1_100,
  }
  const latestAssistant = {
    ...runningSession.messages[0]!,
    id: 'assistant-latest',
    timestamp: 1_200,
  }

  return {
    ...runningSession,
    messages: [firstAssistant, userMessage, latestAssistant],
  }
}

test('user initiated abort stops the run without appending a feedback message', () => {
  const result = applyStreamStateToSession(createRunningSession('session-user-abort'), {
    kind: 'aborted',
    message: '用户停止了运行。',
  })

  assert.equal(result.shouldStopStreaming, true)
  assert.equal(result.session.isStreaming, false)
  assert.equal(result.session.runtime.status, 'aborted')
  assert.equal(result.session.runtime.lastError, '用户停止了运行。')
  assert.equal(result.session.messages.length, 1)
  assert.equal(readFirstText(result.session, 0), 'Working...')
  assert.equal(result.session.trace.at(-1)?.kind, 'aborted')
  assert.equal(result.session.messageRunMarkers.length, 1)
  assert.equal(result.session.messageRunMarkers[0]?.status, 'aborted')
  assert.equal(result.session.messageRunMarkers[0]?.detail, '用户停止了运行。')
})

test('non-user abort stops the run without appending a feedback message', () => {
  const result = applyStreamStateToSession(createRunningSession('session-runtime-abort'), {
    kind: 'aborted',
    message: '浏览器窗口已关闭。',
  })

  assert.equal(result.shouldStopStreaming, true)
  assert.equal(result.session.isStreaming, false)
  assert.equal(result.session.runtime.status, 'aborted')
  assert.equal(result.session.messages.length, 1)
  assert.equal(readFirstText(result.session, 0), 'Working...')
  assert.equal(result.session.trace.at(-1)?.kind, 'aborted')
  assert.equal(result.session.messageRunMarkers.length, 1)
  assert.equal(result.session.messageRunMarkers[0]?.status, 'aborted')
})

test('late done event does not turn an aborted run marker into completed', () => {
  const runningSession = createRunningSession('session-late-done')
  const assistantMessage = runningSession.messages[0]

  assert.ok(assistantMessage)

  const result = applyStreamStateToSession(
    {
      ...runningSession,
      messageRunMarkers: [
        {
          messageId: assistantMessage.id,
          status: 'aborted',
          detail: '用户中止了当前运行',
          turnCount: 1,
          turnKind: 'turn',
          timestamp: 1,
        },
      ],
    },
    {
      kind: 'done',
      message: 'done',
    }
  )

  assert.equal(result.session.messageRunMarkers.length, 1)
  assert.equal(result.session.messageRunMarkers[0]?.status, 'aborted')
})

test('done event records goal mode on the completed run marker', () => {
  const result = applyStreamStateToSession(
    {
      ...createRunningSession('session-goal-marker'),
      goalMode: true,
    },
    {
      kind: 'done',
      message: 'done',
    }
  )

  assert.equal(result.session.messageRunMarkers.length, 1)
  assert.equal(result.session.messageRunMarkers[0]?.status, 'completed')
  assert.equal(result.session.messageRunMarkers[0]?.goalMode, true)
})

test('context compaction event records completed compaction state', () => {
  const result = applyStreamStateToSession(createRunningSession('session-compaction-done'), {
    kind: 'context-compaction',
    turn: 1,
    estimatedTokensBefore: 1,
    estimatedTokensAfter: 1,
    percentBefore: 1,
    percentAfter: 1,
    removedMessages: 0,
    passes: 1,
    targetPercent: 1,
  })

  assert.equal(result.session.runtime.isContextCompacting, false)
  assert.equal(result.session.runtime.contextCompaction.status, 'completed')
  assert.equal(result.session.runtime.contextCompaction.error, null)
  assert.ok(result.session.runtime.contextCompaction.finishedAt)
})

test('done event marks the latest assistant message without reverse cloning messages', () => {
  const result = applyStreamStateToSession(
    createSessionWithMultipleAssistantMessages(),
    {
      kind: 'done',
      message: 'done',
    }
  )
  const source = readFileSync(ChatStreamRuntimeSourcePath, 'utf8')

  assert.equal(result.session.messageRunMarkers.at(-1)?.messageId, 'assistant-latest')
  assert.equal(/\[\s*\.\.\.session\.messages\s*\]\.reverse\(\)\.find/u.test(source), false)
})

test('streaming lifecycle uses the shared latest assistant scan helper', () => {
  const session = createSessionWithMultipleAssistantMessages()
  const source = readFileSync(ChatStreamingLifecycleSourcePath, 'utf8')

  assert.equal(findLastAssistantMessage(session)?.id, 'assistant-latest')
  assert.equal(/\[\s*\.\.\.session\.messages\s*\]\.reverse\(\)\.find/u.test(source), false)
  assert.match(source, /findLastAssistantMessage/u)
})

test('streaming finalization forwards completed runs to workspace checkpoint diff capture', () => {
  const streamingSource = readFileSync(ChatStreamingSourcePath, 'utf8')
  const typingFlushSource = readFileSync(ChatStreamingTypingFlushSourcePath, 'utf8')

  assert.match(streamingSource, /useChatWorkspaceCheckpointDiffCapture/u)
  assert.match(typingFlushSource, /onRunCompleted\?\.\(streamScopeId, completedSession\)/u)
  assert.match(typingFlushSource, /if\s*\(!pending\.pendingStreamEnd\)\s*return/u)
})

test('transport end alone stops streaming without exposing a completed run marker', () => {
  const result = applyStreamEndToSession(createRunningSession('session-transport-end-only'))

  assert.equal(result.isStreaming, false)
  assert.equal(result.messageRunMarkers.length, 0)
})

test('done event advances the latest checkpoint to the completed assistant reply boundary', () => {
  const runningSession = createRunningSession('session-checkpoint-boundary')
  const userMessage = {
    id: 'user-1',
    role: 'user' as const,
    blocks: [],
    timestamp: 1_000,
  }
  const assistantMessage = {
    ...runningSession.messages[0]!,
    id: 'assistant-1',
    timestamp: 1_100,
  }
  const checkpoint = {
    id: 'checkpoint-before-user-1',
    label: '你好',
    createdAt: 1_000,
    messageCount: 0,
    cutoffTimestamp: 1_000,
    workspaceSnapshot: { roots: [{ root: '/repo', commitId: 'before-user-1' }] },
    workspaceSupported: true,
  }
  const session: ChatSession = {
    ...runningSession,
    messages: [userMessage, assistantMessage],
    checkpoints: appendCheckpoint(createCheckpointTimeline(), checkpoint).timeline,
  }

  const result = applyStreamStateToSession(session, {
    kind: 'done',
    message: 'done',
  })
  const restoredCheckpoint = result.session.checkpoints.checkpoints[0]

  assert.equal(restoredCheckpoint?.id, checkpoint.id)
  assert.equal(restoredCheckpoint?.messageCount, 2)
  assert.ok((restoredCheckpoint?.cutoffTimestamp ?? 0) > checkpoint.cutoffTimestamp)
  assert.deepEqual(restoredCheckpoint?.workspaceSnapshot, checkpoint.workspaceSnapshot)
})

test('retrying a later turn preserves already rendered assistant output', () => {
  const runningSession = createRunningSession('session-retry-partial')

  const result = applyStreamStateToSession(runningSession, {
    kind: 'retrying-turn',
    turn: 1,
    attempt: 1,
    maxAttempts: 5,
    message: 'terminated',
  })

  assert.equal(result.session.messages.length, 1)
  assert.equal(readFirstText(result.session, 0), 'Working...')
  assert.equal(result.session.runtime.status, 'running')
  assert.equal(result.session.runtime.connectionRetryAttempt, 1)
  assert.equal(result.session.runtime.connectionRetryMaxAttempts, 5)
  assert.equal(result.session.runtime.connectionRetryMessage, 'terminated')
  assert.equal(result.session.trace.at(-1)?.kind, 'reconnecting')
})

test('phase updates clear stale reconnecting notices after stream activity resumes', () => {
  const runningSession = createRunningSession('session-reconnect-resume')
  const reconnecting = applyStreamStateToSession(runningSession, {
    kind: 'reconnecting',
    attempt: 1,
    maxAttempts: null,
  }).session

  const result = applyStreamStateToSession(reconnecting, {
    kind: 'phase',
    teamPhase: 'executing',
  })

  assert.equal(result.session.runtime.connectionRetryAttempt, null)
  assert.equal(result.session.runtime.connectionRetryMaxAttempts, null)
  assert.equal(result.session.runtime.connectionRetryMessage, null)
  assert.equal(result.session.runtime.teamPhase, 'executing')
})

test('provider request context usage updates the runtime estimate before send', () => {
  const result = applyStreamStateToSession(createRunningSession('session-context-estimate'), {
    kind: 'context-usage-estimate',
    turn: 2,
    model: 'ultra',
    estimatedTokens: 147_644,
    estimatedChars: 590_576,
    contextWindow: 200_000,
    usableContextWindow: 180_000,
    reservedOutputTokens: 20_000,
    tokenPercent: 82.02,
    payloadPercent: 0,
    percent: 82.02,
    source: 'provider-request-compiler',
    pressureKind: 'tokens',
    ledger: [
      {
        id: 'message:1',
        zone: 'recent-turns',
        chars: 400_000,
        estimatedTokens: 100_000,
        action: 'inline',
        reason: 'recent user message',
      },
    ],
    timestamp: 123,
  })

  assert.equal(result.session.runtime.lastContextUsageEstimate?.model, 'ultra')
  assert.equal(result.session.runtime.lastContextUsageEstimate?.turn, 2)
  assert.equal(result.session.runtime.lastContextUsageEstimate?.estimatedTokens, 147_644)
  assert.equal(result.session.runtime.lastContextUsageEstimate?.contextWindow, 200_000)
  assert.equal(result.session.runtime.lastContextUsageEstimate?.usableContextWindow, 180_000)
  assert.equal(result.session.runtime.lastContextUsageEstimate?.reservedOutputTokens, 20_000)
  assert.equal(result.session.runtime.lastContextUsageEstimate?.tokenPercent, 82.02)
  assert.equal(result.session.runtime.lastContextUsageEstimate?.percent, 82.02)
  assert.equal(
    result.session.runtime.lastContextUsageEstimate?.source,
    'provider-request-compiler'
  )
  assert.equal(result.session.runtime.lastContextUsageEstimate?.pressureKind, 'tokens')
  assert.equal(result.session.runtime.lastContextUsageEstimate?.ledger?.[0]?.zone, 'recent-turns')
  assert.equal(result.session.runtime.lastContextUsageEstimate?.timestamp, 123)
})

test('turn context debug snapshots do not replace provider request runtime estimates', () => {
  const session = {
    ...createRunningSession('session-turn-context-debug'),
    runtime: {
      ...createRunningSession('runtime-source').runtime,
      lastContextUsageEstimate: {
        turn: 1,
        model: 'ultra',
        estimatedTokens: 50_000,
        estimatedChars: 200_000,
        contextWindow: 200_000,
        usableContextWindow: 180_000,
        reservedOutputTokens: 20_000,
        tokenPercent: 27.78,
        payloadPercent: 0,
        percent: 27.78,
        source: 'provider-request-compiler' as const,
        pressureKind: 'none' as const,
        ledger: [],
        timestamp: 100,
      },
    },
  }

  const result = applyDebugPayloadToSession(
    session,
    {
      kind: 'turn-context',
      turn: 2,
      roleId: 'chat',
      roleLabel: 'Chat',
      roleDescription: '',
      workflowType: 'chat',
      roleExpectedOutput: 'conversation',
      roleSkillMarkdown: '',
      roleRouteNote: '',
      roleRuntimeModel: {
        provider: 'airjelly',
        model: 'ultra',
        contextWindow: 200_000,
        resolutionSource: 'chat-config',
        resolutionTrace: [{ provider: 'airjelly', model: 'ultra', status: 'selected' }],
        fallbackReason: null,
      },
      systemPrompt: 'runtime system prompt',
      devEnvironmentContext: null,
      stableCutoff: 0,
      promptSegments: [],
      skippedPromptSegments: [],
      recalledMemories: [],
      messages: [{ role: 'user', content: 'new debug context' }],
      allowedTools: [],
      enabledToolCategories: [],
      toolSchemaTelemetry: null,
      runProfileTelemetry: null,
    },
    null
  )

  assert.equal(result.runtime.lastContextUsageEstimate, session.runtime.lastContextUsageEstimate)
  assert.equal(result.turnContexts.length, 1)
})
