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

const ChatExecutionSendMessagePath = resolve(
  'src/renderer/src/hooks/chat/runtime/hooks/useChatExecutionActions/useChatExecutionSendMessage.ts'
)
const ChatExecutionResolveConfirmationPath = resolve(
  'src/renderer/src/hooks/chat/runtime/hooks/useChatExecutionActions/useChatExecutionResolveConfirmation.ts'
)
const ChatExecutionFailureHandlerPath = resolve(
  'src/renderer/src/hooks/chat/runtime/hooks/useChatExecutionActions/useChatExecutionFailureHandler.ts'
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
    /prepareSessionStreamStart\(sessionId,\s*\{\s*htmlArtifactProtocolEnabled:\s*false,?\s*\}\)/u
  )
  assert.doesNotMatch(
    source,
    /htmlArtifactProtocolEnabled:\s*!isSystemSpace\s*&&\s*!!submission\.promptFeatures\?\.includes\('html-artifact'\)/u
  )
})

test('chat execution request carries workspace root routing metadata', () => {
  const source = readFileSync(ChatExecutionSendMessagePath, 'utf8')

  assert.match(source, /workspaceRoot:\s*currentSession\.rootPath\s*\|\|\s*undefined/u)
})

test('chat send derives its working session from the active member session', () => {
  const source = readFileSync(ChatExecutionSendMessagePath, 'utf8')

  // member=session：当前会话即活跃成员会话本身（不再有容器内 workspace context 投影）。
  // stateRef 穿透已清理：发送路径直接读 chatStore 的最新状态。
  assert.match(source, /const sourceSession = getActiveSession\(getChatState\(\)\)/u)
  assert.match(source, /const currentSession = sourceSession/u)
})


test('send and confirmation state mutations write through the member session', () => {
  const sendSource = readFileSync(ChatExecutionSendMessagePath, 'utf8')
  const confirmationSource = readFileSync(ChatExecutionResolveConfirmationPath, 'utf8')

  // member=session：直接对成员会话写更新（updateSessionWorkspaceContext 已收敛为 2 参 passthrough）。
  assert.match(sendSource, /updateSessionWorkspaceContext\(\s*session,/u)
  assert.match(sendSource, /updateSessionWorkspaceContext\(\s*current,/u)
  assert.match(confirmationSource, /updateSessionWorkspaceContext\(\s*session,/u)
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
  // member=session：scope key 即成员会话 id，失败直接写到该会话（不再经 workspaceContext 间接层）。
  assert.match(handlerSource, /readChatStreamSourceSessionIdFromScope\(streamScopeId\)/u)
  assert.match(handlerSource, /applyExecutionFailureToSession\(session,\s*message\)/u)
})

test('dev branch initialization uses the active workspace context project root', () => {
  const source = readFileSync(ChatExecutionSendMessagePath, 'utf8')

  assert.match(source, /const activeRoot = currentSession\.rootPath\?\.trim\(\)/u)
  assert.doesNotMatch(
    source,
    /const activeRoot = loadPersistedSessionWorkspace\(sessionId\)\.activeRoot/u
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
