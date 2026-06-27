/**
 * @test-meta
 * title: 聊天流式事件模型
 * summary: 渲染层 · 钩子钩子：聊天流式事件模型的状态流转、副作用与生命周期。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { test } from 'bun:test'

import { ChatStreamConsumer } from '@velaros/core/chat-stream'
import { AirJellyAutoModelId } from '@velaros/core/constants/modelCatalog'
import type { ChatStreamEvent, StreamTurnContextPayload } from '@velaros/core/types'

import {
  hasHtmlArtifactProtocolPrompt,
  isTerminalStreamEvent,
  readEnabledPromptFeatures,
  shouldDropLateStreamInput,
  shouldRecoverStoppedSessionForStreamEvent,
  shouldRecoverStreamingAfterDisconnect,
  shouldRecoverStreamSnapshot,
  shouldSyncRuntimeModelToSession,
} from '../../../renderer/src/hooks/chat/runtime/models/chatStreamingEventModel'
import { getChatStreamConsumer } from '../../../renderer/src/hooks/chat/runtime/models/chatStreamingStore'

const ChatExecutionSendMessagePath = resolve(
  'src/renderer/src/hooks/chat/runtime/hooks/useChatExecutionActions/useChatExecutionSendMessage.ts'
)
const ChatExecutionResolveConfirmationPath = resolve(
  'src/renderer/src/hooks/chat/runtime/hooks/useChatExecutionActions/useChatExecutionResolveConfirmation.ts'
)
const ChatExecutionFailureHandlerPath = resolve(
  'src/renderer/src/hooks/chat/runtime/hooks/useChatExecutionActions/useChatExecutionFailureHandler.ts'
)
const ChatStreamSnapshotRecoveryPath = resolve(
  'src/renderer/src/hooks/chat/runtime/hooks/useChatStreamSnapshotRecovery.ts'
)
const ChatStreamingSourcePath = resolve(
  'src/renderer/src/hooks/chat/runtime/hooks/useChatStreaming.ts'
)
const ChatStreamingEventApplicatorsPath = resolve(
  'src/renderer/src/hooks/chat/runtime/hooks/useChatStreaming/useChatStreamingEventApplicators.ts'
)
const ChatStreamingSessionRegistryPath = resolve(
  'src/renderer/src/hooks/chat/runtime/hooks/useChatStreaming/useChatStreamingSessionRegistry.ts'
)
const ChatStreamingLifecyclePath = resolve(
  'src/renderer/src/hooks/chat/runtime/hooks/useChatStreaming/useChatStreamingLifecycle.ts'
)

type RuntimeModel = NonNullable<StreamTurnContextPayload['roleRuntimeModel']>

function createRuntimeModel(overrides: Partial<RuntimeModel> = {}): RuntimeModel {
  return {
    provider: 'openai',
    model: 'gpt-test',
    contextWindow: 128000,
    resolutionSource: 'chat-config',
    resolutionTrace: [{ provider: 'openai', model: 'gpt-test', status: 'selected' }],
    fallbackReason: null,
    ...overrides,
  }
}

test('stream event model extracts unique supported prompt features', () => {
  assert.deepEqual(
    readEnabledPromptFeatures({
      enabledPromptFeatures: ['office', 'widget', 'office', 'unknown', 7, 'computer-use'],
    }),
    ['office', 'computer-use']
  )
})

test('stream event model ignores missing or malformed prompt feature payloads', () => {
  assert.deepEqual(readEnabledPromptFeatures(null), [])
  assert.deepEqual(readEnabledPromptFeatures({}), [])
  assert.deepEqual(readEnabledPromptFeatures({ enabledPromptFeatures: 'office' }), [])
})

test('stream event model detects html artifact protocol from turn-context prompt segments', () => {
  assert.equal(
    hasHtmlArtifactProtocolPrompt({
      promptSegments: [
        {
          id: 'runtime.html-artifact-protocol',
          stability: 'stable',
          source: 'built-in',
          priority: 705,
          text: 'HTML Artifact 流式协议',
        },
      ],
    } as StreamTurnContextPayload),
    true
  )
  assert.equal(
    hasHtmlArtifactProtocolPrompt({
      promptSegments: [
        {
          id: 'runtime.visual-widget-tools',
          stability: 'stable',
          source: 'built-in',
          priority: 700,
          text: '可视化与富输出',
        },
      ],
    } as StreamTurnContextPayload),
    false
  )
})

test('html artifact parser waits for actual turn-context prompt segment before activation', () => {
  const source = readFileSync(ChatExecutionSendMessagePath, 'utf8')

  assert.match(
    source,
    /prepareSessionStreamStart\(sessionId,\s*\{\s*htmlArtifactProtocolEnabled:\s*false,\s*workspaceContextId:\s*activeWorkspaceContextId,?\s*\}\)/u
  )
  assert.doesNotMatch(
    source,
    /htmlArtifactProtocolEnabled:\s*!isSystemSpace\s*&&\s*!!submission\.promptFeatures\?\.includes\('html-artifact'\)/u
  )
})

test('chat execution request carries workspace context routing metadata', () => {
  const source = readFileSync(ChatExecutionSendMessagePath, 'utf8')

  assert.match(source, /workspaceContextId:\s*activeWorkspaceContextId/u)
  assert.match(source, /workspaceRoot:\s*currentSession\.projectRef\s*\|\|\s*undefined/u)
})

test('chat send derives its working session from the active workspace context view', () => {
  const source = readFileSync(ChatExecutionSendMessagePath, 'utf8')

  assert.match(source, /const sourceSession = getActiveSession\(stateRef\.current\)/u)
  assert.match(
    source,
    /const currentSession = deriveSessionWorkspaceContextView\(\s*sourceSession,\s*activeWorkspaceContextId\s*\)/u
  )
  assert.doesNotMatch(source, /const currentSession = getActiveSession\(stateRef\.current\)/u)
})

test('confirmation resume marks the active workspace context stream as running', () => {
  const source = readFileSync(ChatExecutionResolveConfirmationPath, 'utf8')

  assert.match(
    source,
    /const workspaceContextId = currentSession\.activeWorkspaceContextId/u
  )
  assert.match(
    source,
    /getChatStreamScopeId\(\s*sessionId,\s*workspaceContextId\s*\)/u
  )
  assert.match(source, /markSessionStreaming\(streamScopeId,\s*true\)/u)
  assert.doesNotMatch(source, /markSessionStreaming\(sessionId,\s*true\)/u)
})

test('send and confirmation state mutations write through the active workspace context view', () => {
  const sendSource = readFileSync(ChatExecutionSendMessagePath, 'utf8')
  const confirmationSource = readFileSync(ChatExecutionResolveConfirmationPath, 'utf8')

  assert.match(sendSource, /updateSessionWorkspaceContext/u)
  assert.match(
    sendSource,
    /updateSessionWorkspaceContext\(\s*session,\s*activeWorkspaceContextId,/u
  )
  assert.match(
    sendSource,
    /updateSessionWorkspaceContext\(\s*current,\s*activeWorkspaceContextId,/u
  )
  assert.match(confirmationSource, /updateSessionWorkspaceContext/u)
  assert.match(
    confirmationSource,
    /updateSessionWorkspaceContext\(\s*session,\s*workspaceContextId,/u
  )
  assert.doesNotMatch(
    sendSource,
    /updateSession\(sessionId,\s*\(session\)\s*=>\s*applyOptimisticUserMessageToSession\(session/u
  )
  assert.doesNotMatch(
    confirmationSource,
    /updateSession\(sessionId,\s*\(session\)\s*=>\s*applyConfirmationResolveToSession\(session\)/u
  )
})

test('execution failure handling preserves workspace context stream scope', () => {
  const sendSource = readFileSync(ChatExecutionSendMessagePath, 'utf8')
  const confirmationSource = readFileSync(ChatExecutionResolveConfirmationPath, 'utf8')
  const handlerSource = readFileSync(ChatExecutionFailureHandlerPath, 'utf8')

  assert.doesNotMatch(sendSource, /handleExecutionFailureForSession\(sessionId,\s*error\)/u)
  assert.match(sendSource, /handleExecutionFailureForSession\(streamScopeId,\s*error\)/u)
  assert.doesNotMatch(confirmationSource, /handleExecutionFailureForSession\(sessionId,\s*error\)/u)
  assert.match(confirmationSource, /handleExecutionFailureForSession\(streamScopeId,\s*error\)/u)
  assert.match(handlerSource, /readChatStreamSourceSessionIdFromScope\(streamScopeId\)/u)
  // contextId 由 scope key 解析（不再依赖并行 Map）。
  assert.match(handlerSource, /readChatStreamWorkspaceContextIdFromScope\(streamScopeId\)/u)
  assert.match(handlerSource, /updateSessionWorkspaceContext/u)
})

test('dev branch initialization uses the active workspace context project root', () => {
  const source = readFileSync(ChatExecutionSendMessagePath, 'utf8')

  assert.match(source, /const activeRoot = currentSession\.projectRef\?\.trim\(\)/u)
  assert.doesNotMatch(
    source,
    /const activeRoot = loadPersistedSessionWorkspace\(sessionId\)\.activeRoot/u
  )
})

test('stream consumers isolate workspace contexts under the same source session', () => {
  const sessionId = 'session-stream-consumer-context'
  const contextA = getChatStreamConsumer(sessionId, 'ctx-a')
  const contextB = getChatStreamConsumer(sessionId, 'ctx-b')

  contextA.acceptAppliedSequence(7)

  assert.notEqual(contextA, contextB)
  assert.equal(contextA.latestAppliedSequence, 7)
  assert.equal(contextB.latestAppliedSequence, 0)
})

test('stream snapshot recovery requests only workspace context scoped cursors', () => {
  const source = readFileSync(ChatStreamSnapshotRecoveryPath, 'utf8')

  assert.match(source, /workspaceContextCursors/u)
  assert.match(source, /workspaceContextId:\s*context\.id/u)
  assert.doesNotMatch(source, /getChatStreamConsumer\(session\.id\)\.latestAppliedSequence/u)
})

test('stream state handlers do not fall back to mutating session-level state', () => {
  const streamingSource = readFileSync(ChatStreamingSourcePath, 'utf8')
  const applicatorsSource = readFileSync(ChatStreamingEventApplicatorsPath, 'utf8')
  const registrySource = readFileSync(ChatStreamingSessionRegistryPath, 'utf8')
  const lifecycleSource = readFileSync(ChatStreamingLifecyclePath, 'utf8')
  const failureHandlerSource = readFileSync(ChatExecutionFailureHandlerPath, 'utf8')

  assert.doesNotMatch(streamingSource, /if \(!workspaceContextId\)\s*\{\s*updateSession\(sourceSessionId,\s*updater\)/u)
  assert.doesNotMatch(applicatorsSource, /:\s*updater\(session\)/u)
  assert.doesNotMatch(registrySource, /:\s*session\??\.messages/u)
  assert.doesNotMatch(registrySource, /:\s*session\s*$/um)
  assert.doesNotMatch(registrySource, /:\s*updateRecoveredSession\(session\)/u)
  assert.doesNotMatch(lifecycleSource, /:\s*markAborted\(sourceSession\)/u)
  assert.doesNotMatch(lifecycleSource, /:\s*session\s*$/um)
  assert.doesNotMatch(lifecycleSource, /:\s*nextTargetSession\s*$/um)
  assert.doesNotMatch(failureHandlerSource, /:\s*applyExecutionFailureToSession\(session,\s*message\)/u)
})

test('workspace context switching flushes only the selected stream scope', () => {
  const sessionActionsSource = readFileSync(
    resolve('src/renderer/src/hooks/chat/runtime/hooks/useChatSessionActions.ts'),
    'utf8'
  )
  const applicatorsSource = readFileSync(ChatStreamingEventApplicatorsPath, 'utf8')

  assert.match(
    applicatorsSource,
    /const replayPendingLog = useMemoizedFn\(\(\s*sessionId: string,\s*workspaceContextId\?: LooseOptional<string>\s*\): void =>/u
  )
  assert.match(
    sessionActionsSource,
    /flushSessionCache\(current\.id,\s*normalizedContextId\)/u
  )
  assert.match(
    sessionActionsSource,
    /flushSessionCache\(current\.id,\s*targetContextId\)/u
  )
  assert.match(
    sessionActionsSource,
    /flushSessionCache\(sessionId,\s*normalizedWorkspaceContextId\)/u
  )
  assert.doesNotMatch(
    sessionActionsSource,
    /flushSessionCache\(sessionId\)\s*\n\s*if \(targetContext\)/u
  )
})

test('stream event model does not sync resolved AirJelly internals into the session model', () => {
  assert.equal(shouldSyncRuntimeModelToSession(null), false)
  assert.equal(shouldSyncRuntimeModelToSession(createRuntimeModel()), false)
  assert.equal(
    shouldSyncRuntimeModelToSession(
      createRuntimeModel({
        provider: 'openai',
        model: 'gpt-5.5',
        resolutionSource: 'provider-pool',
        resolutionTrace: [
          { provider: 'freellmapi', model: 'auto', status: 'skipped', reason: 'provider failed' },
          { provider: 'openai', model: 'gpt-5.5', status: 'selected' },
        ],
        fallbackReason: 'provider failed',
      })
    ),
    false
  )
  assert.equal(
    shouldSyncRuntimeModelToSession(
      createRuntimeModel({
        provider: 'airjelly',
        model: AirJellyAutoModelId,
        resolutionTrace: [{ provider: 'airjelly', model: AirJellyAutoModelId, status: 'selected' }],
      })
    ),
    false
  )
  assert.equal(
    shouldSyncRuntimeModelToSession(
      createRuntimeModel({
        provider: 'airjelly',
        model: 'gpt-5.4',
        resolutionTrace: [{ provider: 'airjelly', model: 'gpt-5.4', status: 'selected' }],
      })
    ),
    false
  )
})

test('stream event model identifies terminal events for snapshot recovery', () => {
  assert.equal(isTerminalStreamEvent({ type: 'end' }), true)
  assert.equal(
    isTerminalStreamEvent({ type: 'error', payload: { code: 'UNKNOWN', message: 'failed' } }),
    true
  )
  assert.equal(isTerminalStreamEvent({ type: 'state', payload: { kind: 'done' } }), true)
  assert.equal(
    isTerminalStreamEvent({ type: 'state', payload: { kind: 'aborted', message: 'stopped' } }),
    true
  )
  assert.equal(
    isTerminalStreamEvent({ type: 'state', payload: { kind: 'error', message: 'failed' } }),
    true
  )
  assert.equal(
    isTerminalStreamEvent({
      type: 'state',
      payload: { kind: 'phase', teamPhase: 'executing' },
    } satisfies ChatStreamEvent),
    false
  )
})

test('stream event model does not recover stopped sessions for terminal events', () => {
  assert.equal(shouldRecoverStoppedSessionForStreamEvent({ type: 'end' }), false)
  assert.equal(
    shouldRecoverStoppedSessionForStreamEvent({
      type: 'error',
      payload: { code: 'UNKNOWN', message: 'failed' },
    }),
    false
  )
  assert.equal(
    shouldRecoverStoppedSessionForStreamEvent({
      type: 'state',
      payload: { kind: 'error', message: 'failed' },
    }),
    false
  )
  assert.equal(
    shouldRecoverStoppedSessionForStreamEvent({
      type: 'state',
      payload: { kind: 'phase', teamPhase: 'executing' },
    }),
    true
  )
})

test('stream event model drops late input after user abort', () => {
  const consumer = new ChatStreamConsumer('session-user-abort')
  consumer.markUserAborted()

  assert.equal(shouldDropLateStreamInput(consumer), true)
  assert.equal(shouldRecoverStreamingAfterDisconnect(consumer), false)
})

test('stream event model allows disconnect recovery for active consumers', () => {
  const consumer = new ChatStreamConsumer('session-reconnect')
  consumer.prepareForStreamStart()

  assert.equal(shouldDropLateStreamInput(consumer), false)
  assert.equal(shouldRecoverStreamingAfterDisconnect(consumer), true)
})

test('stream event model blocks disconnect recovery after normal completion', () => {
  const consumer = new ChatStreamConsumer('session-completed')
  consumer.markTerminal('completed')

  assert.equal(shouldDropLateStreamInput(consumer), false)
  assert.equal(shouldRecoverStreamingAfterDisconnect(consumer), false)
})

test('stream event model still recovers active snapshots for reconnects', () => {
  assert.equal(
    shouldRecoverStreamSnapshot(
      {
        isStreaming: true,
        items: [
          {
            kind: 'event',
            sequence: 1,
            event: { type: 'state', payload: { kind: 'reconnecting', attempt: 1 } },
          },
        ],
      },
      false
    ),
    true
  )
  assert.equal(
    shouldRecoverStreamSnapshot(
      {
        isStreaming: true,
        items: [
          {
            kind: 'event',
            sequence: 1,
            event: { type: 'state', payload: { kind: 'reconnecting', attempt: 1 } },
          },
        ],
      },
      true
    ),
    false
  )
  assert.equal(
    shouldRecoverStreamSnapshot(
      {
        isStreaming: true,
        items: [
          {
            kind: 'event',
            sequence: 1,
            event: { type: 'state', payload: { kind: 'aborted', message: 'stopped' } },
          },
        ],
      },
      false
    ),
    false
  )
})

test('user abort blocks snapshot recovery even when snapshot includes stream end marker', () => {
  assert.equal(
    shouldRecoverStreamSnapshot(
      {
        isStreaming: true,
        items: [
          {
            kind: 'event',
            sequence: 1,
            event: { type: 'state', payload: { kind: 'reconnecting', attempt: 1 } },
          },
          { kind: 'event', sequence: 2, event: { type: 'end' } },
        ],
      },
      true
    ),
    false
  )
})
