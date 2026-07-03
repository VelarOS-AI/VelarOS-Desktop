/**
 * @test-meta
 * title: 聊天发送乐观渲染
 * summary: 渲染层 · 聊天：验证普通发送在等待工作区准备和检查点捕获前先把用户消息渲染到会话。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

import type { ChatMessage, StreamExecutionGraphPayload } from '@velaros/core/types'

import type { ChatWorkerThread } from '@hooks/chat'

import { applyOptimisticUserMessageToSession } from '../../../renderer/src/hooks/chat/state/session/chatExecutionActions'
import {
  createSession,
  makeTextBlock,
} from '../../../renderer/src/hooks/chat/state/session/chatSessionState'

const TestDir = dirname(fileURLToPath(import.meta.url))
const SendMessagePath = resolve(
  TestDir,
  '../../../renderer/src/hooks/chat/runtime/hooks/useChatExecutionActions/useChatExecutionSendMessage.ts'
)
const ConversationPanePath = resolve(
  TestDir,
  '../../../renderer/src/components/chat/conversation/layout/ChatConversationPane.tsx'
)

function readSendMessageSource(): string {
  return readFileSync(SendMessagePath, 'utf8')
}

function readConversationPaneSource(): string {
  return readFileSync(ConversationPanePath, 'utf8')
}

function createVisibleUserMessage(): ChatMessage {
  return {
    id: 'user-1',
    role: 'user',
    runId: 'run-1',
    turnId: 'run-1',
    blocks: [makeTextBlock('先显示这条消息')],
    timestamp: 10,
  }
}

test('applyOptimisticUserMessageToSession appends the user message and clears stale terminal state', () => {
  const baseSession = createSession({ id: 'session-1', createdAt: 1 })
  const session = {
    ...baseSession,
    executionGraph: {
      kind: 'execution-graph',
      executionId: 'old-execution',
      sourceSessionId: 'session-1',
      status: 'failed',
      currentTaskId: null,
      currentRecommendedAction: null,
      currentExecutionAdvice: null,
      planView: null,
      roleId: null,
      roleLabel: null,
      tasks: [],
      events: [],
    } satisfies StreamExecutionGraphPayload,
    isStreaming: false,
    workerThreads: [
      {
        threadId: 'old-thread',
        taskId: null,
        nodeId: null,
        title: 'old subagent',
        agentName: null,
        roleId: null,
        phase: null,
        status: 'failed',
        workspaceTarget: null,
        dag: null,
        subagentType: null,
        customAgentName: null,
        mode: null,
        model: null,
        startedAt: 2,
        updatedAt: 3,
        input: null,
        output: null,
        summary: null,
        error: 'old error',
        messages: [],
      } satisfies ChatWorkerThread,
    ],
    runtime: {
      ...baseSession.runtime,
      status: 'aborted' as const,
      teamPhase: null,
      lastError: '上一轮已中断',
      lastRunStartedAt: 2,
      lastRunFinishedAt: 5,
    },
  }
  const userMessage = createVisibleUserMessage()

  const updated = applyOptimisticUserMessageToSession(session, userMessage)
  const updatedAgain = applyOptimisticUserMessageToSession(updated, userMessage)

  assert.equal(updated.messages.length, 1)
  assert.equal(updated.messages[0]?.id, userMessage.id)
  // member.title = 工作区身份名，乐观追加不再用首条消息覆盖它（对话名由 folder 层按消息派生）。
  assert.equal(updated.title, baseSession.title)
  assert.equal(updated.isStreaming, true)
  assert.equal(updated.runtime.status, 'running')
  assert.equal(updated.runtime.teamPhase, 'creating-task')
  assert.equal(updated.runtime.lastError, null)
  assert.equal(updated.runtime.lastRunFinishedAt, null)
  assert.ok((updated.runtime.lastRunStartedAt ?? 0) > 2)
  assert.equal(updated.executionGraph, null)
  assert.equal(updated.workerThreads.length, 0)
  assert.equal(updatedAgain.messages.length, 1)
  assert.equal(updatedAgain.runtime.status, 'running')
})

test('normal chat send renders the user message before workspace preparation awaits', () => {
  const source = readSendMessageSource()
  const normalSendStart = source.indexOf('const userMessage = createUserMessage(')
  assert.notEqual(normalSendStart, -1)

  const optimisticAppendIndex = source.indexOf(
    'applyOptimisticUserMessageToSession',
    normalSendStart
  )
  const workspacePrepareIndex = source.indexOf(
    'await prepareWorkspaceForOutboundMessage',
    normalSendStart
  )
  const checkpointCaptureIndex = source.indexOf('captureWorkspaceCheckpoint', normalSendStart)

  assert.notEqual(optimisticAppendIndex, -1)
  assert.notEqual(workspacePrepareIndex, -1)
  assert.notEqual(checkpointCaptureIndex, -1)
  assert.ok(
    optimisticAppendIndex < workspacePrepareIndex,
    'the visible user message and running state should be applied before workspace preparation starts'
  )
  assert.ok(
    optimisticAppendIndex < checkpointCaptureIndex,
    'the visible user message should be appended before checkpoint capture starts'
  )
})

test('active plan and goal docks are bounded by the latest user message', () => {
  const source = readConversationPaneSource()

  assert.match(source, /if \(message\.role === 'user'\) return null/u)
})

test('live status queue resets when a new run starts in the same session', () => {
  const source = readConversationPaneSource()

  assert.match(source, /const liveStatusResetKey = \[/u)
  assert.match(source, /runtime\.lastRunStartedAt/u)
  // 运行推进判定统一走 interaction state（isRunActive）。
  assert.match(source, /useQueuedLiveStatusText\(\s*liveTraceSummary,\s*isRunActive,\s*liveStatusResetKey/us)
})
