/**
 * @test-meta
 * title: 会话时间旅行状态变换（纯逻辑）
 * summary: 渲染层 · 非破坏式后退/前进/fork 的 ChatSession 状态变换。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type {
  ChatSession,
  ConversationCheckpoint,
} from '../../../renderer/src/hooks/chat/runtime/models/chatTypes'

type ChatMessage = ChatSession['messages'][number]
import { createFreshSession } from '../../../renderer/src/hooks/chat/state/session/chatSessionFactories'
import {
  forkSessionTimelineOnSend,
  resolveCheckpointReplyCompletionTarget,
  restoreSessionToCheckpoint,
  restoreSessionToHead,
} from '../../../renderer/src/hooks/chat/state/session/chatSessionTimeTravel.pure'
import { appendCheckpoint } from '../../../renderer/src/hooks/chat/state/session/conversationCheckpoints.pure'

function message(index: number): ChatMessage {
  return {
    id: `m${index}`,
    role: index % 2 === 0 ? 'user' : 'assistant',
    blocks: [],
    timestamp: (index + 1) * 100,
  }
}

function checkpoint(id: string, messageCount: number, cutoffTimestamp: number): ConversationCheckpoint {
  return {
    id,
    label: id,
    createdAt: cutoffTimestamp,
    messageCount,
    cutoffTimestamp,
    workspaceSnapshot: { roots: [{ root: '/repo', commitId: `commit-${id}` }] },
    workspaceSupported: true,
  }
}

function providerEstimate(): NonNullable<ChatSession['runtime']['lastContextUsageEstimate']> {
  return {
    turn: 2,
    model: 'ultra',
    estimatedTokens: 98_000,
    estimatedChars: 392_000,
    contextWindow: 200_000,
    usableContextWindow: 180_000,
    reservedOutputTokens: 20_000,
    tokenPercent: 54.44,
    payloadPercent: 0,
    percent: 54.44,
    source: 'provider-request-compiler',
    pressureKind: 'tokens',
    ledger: [
      {
        id: 'message:m4',
        zone: 'recent-turns',
        chars: 120_000,
        estimatedTokens: 30_000,
        action: 'inline',
        reason: 'future head request',
      },
    ],
    timestamp: 500,
  }
}

function headSession(): ChatSession {
  const session = createFreshSession()
  const messages = [0, 1, 2, 3, 4].map(message)
  return {
    ...session,
    messages,
    messageRunMarkers: [
      { messageId: 'm1' },
      { messageId: 'm3' },
    ] as ChatSession['messageRunMarkers'],
    trace: [{ timestamp: 150 }, { timestamp: 350 }] as ChatSession['trace'],
    turnContexts: [{ timestamp: 150 }, { timestamp: 350 }] as ChatSession['turnContexts'],
    runtime: {
      ...session.runtime,
      lastContextUsageEstimate: providerEstimate(),
    },
  }
}

test('restoreSessionToCheckpoint 裁剪视图并把头部存入 headSnapshot', () => {
  const session = headSession()
  const cp = checkpoint('cp2', 2, 250)
  const restored = restoreSessionToCheckpoint(session, cp, {
    snapshot: { roots: [{ root: '/repo', commitId: 'head-commit' }] },
    checkpointId: 'head-cp',
  })

  assert.deepEqual(
    restored.messages.map((m) => m.id),
    ['m0', 'm1']
  )
  // run markers 仅保留可见消息的。
  assert.deepEqual(
    restored.messageRunMarkers.map((marker) => marker.messageId),
    ['m1']
  )
  // trace / turnContexts 按 cutoff 过滤。
  assert.equal(restored.trace.length, 1)
  assert.equal(restored.turnContexts.length, 1)
  // 头部完整状态被保存，含工作区引用。
  assert.equal(restored.headSnapshot?.messages.length, 5)
  assert.deepEqual(restored.headSnapshot?.workspaceSnapshot, {
    roots: [{ root: '/repo', commitId: 'head-commit' }],
  })
  assert.equal(restored.headSnapshot?.workspaceCheckpointId, 'head-cp')
  assert.equal(restored.checkpoints.activeCheckpointId, 'cp2')
  assert.equal(restored.runtime.lastContextUsageEstimate, null)
})

test('resolveCheckpointReplyCompletionTarget advances legacy pre-user checkpoints to the completed reply', () => {
  const session: ChatSession = {
    ...headSession(),
    messages: [0, 1, 2, 3].map(message),
    messageRunMarkers: [
      {
        messageId: 'm1',
        status: 'completed',
        detail: null,
        turnCount: 1,
        turnKind: 'turn',
        timestamp: 180,
      },
    ],
  }
  const legacyCheckpoint = checkpoint('legacy', 0, 100)

  const resolved = resolveCheckpointReplyCompletionTarget(session, legacyCheckpoint)

  assert.equal(resolved.messageCount, 2)
  assert.equal(resolved.cutoffTimestamp, 300)
  assert.deepEqual(resolved.workspaceSnapshot, legacyCheckpoint.workspaceSnapshot)
})

test('在旅行中再后退仍以原头部切片（非破坏）', () => {
  const session = headSession()
  const first = restoreSessionToCheckpoint(session, checkpoint('cp3', 3, 350), {
    snapshot: { roots: [{ root: '/repo', commitId: 'head-commit' }] },
    checkpointId: 'head-cp',
  })
  // 此时 messages 已裁到 3；再后退到 cp1（messageCount=1）应从原 5 条头部切片。
  const second = restoreSessionToCheckpoint(first, checkpoint('cp1', 1, 150))
  assert.deepEqual(
    second.messages.map((m) => m.id),
    ['m0']
  )
  // headSnapshot 仍是原始 5 条，工作区引用保持首次捕获的。
  assert.equal(second.headSnapshot?.messages.length, 5)
  assert.deepEqual(second.headSnapshot?.workspaceSnapshot, {
    roots: [{ root: '/repo', commitId: 'head-commit' }],
  })
})

test('restoreSessionToCheckpoint preserves paging when head only has a loaded window', () => {
  const session: ChatSession = {
    ...headSession(),
    messages: [70, 71, 72, 73, 74].map(message),
    messagePaging: { loadedFromIndex: 70, totalCount: 75 },
  }

  const withinWindow = restoreSessionToCheckpoint(session, checkpoint('cp73', 73, 7_350))
  assert.deepEqual(
    withinWindow.messages.map((m) => m.id),
    ['m70', 'm71', 'm72']
  )
  assert.deepEqual(withinWindow.messagePaging, { loadedFromIndex: 70, totalCount: 73 })

  const beforeWindow = restoreSessionToCheckpoint(session, checkpoint('cp50', 50, 5_000))
  assert.deepEqual(beforeWindow.messages, [])
  assert.deepEqual(beforeWindow.messagePaging, { loadedFromIndex: 50, totalCount: 50 })
})

test('restoreSessionToCheckpoint rejects checkpoints beyond the available head boundary', () => {
  const session = headSession()

  assert.throws(
    () => restoreSessionToCheckpoint(session, checkpoint('stale', 8, 800)),
    /checkpoint boundary is no longer available/
  )
})

test('restoreSessionToHead 恢复完整头部并清空快照', () => {
  const session = headSession()
  const traveled = restoreSessionToCheckpoint(session, checkpoint('cp2', 2, 250))
  const head = restoreSessionToHead(traveled)
  assert.deepEqual(
    head.messages.map((m) => m.id),
    ['m0', 'm1', 'm2', 'm3', 'm4']
  )
  assert.equal(head.headSnapshot, null)
  assert.equal(head.checkpoints.activeCheckpointId, null)
  assert.equal(head.trace.length, 2)
  assert.equal(head.runtime.lastContextUsageEstimate, null)
})

test('forkSessionTimelineOnSend 在过去发消息时丢弃未来分支与 headSnapshot', () => {
  let timeline = createFreshSession().checkpoints
  for (const cp of [checkpoint('a', 0, 100), checkpoint('b', 2, 300), checkpoint('c', 4, 500)]) {
    timeline = appendCheckpoint(timeline, cp).timeline
  }
  const session: ChatSession = {
    ...headSession(),
    checkpoints: { ...timeline, activeCheckpointId: 'b' },
    headSnapshot: {
      messages: [0, 1, 2, 3, 4].map(message),
      messageRunMarkers: [],
      trace: [],
      turnContexts: [],
      workspaceSnapshot: { roots: [{ root: '/repo', commitId: 'head' }] },
      workspaceCheckpointId: 'head-cp',
    },
  }
  const fork = forkSessionTimelineOnSend(session)
  assert.deepEqual(
    fork.checkpoints.checkpoints.map((cp) => cp.id),
    ['a', 'b']
  )
  assert.deepEqual(
    fork.evicted.map((cp) => cp.id),
    ['c']
  )
  assert.equal(fork.headSnapshot, null)
  assert.equal(fork.checkpoints.activeCheckpointId, null)
})

test('forkSessionTimelineOnSend 未在旅行时原样返回', () => {
  const session = headSession()
  const fork = forkSessionTimelineOnSend(session)
  assert.equal(fork.evicted.length, 0)
  assert.equal(fork.headSnapshot, session.headSnapshot)
})
