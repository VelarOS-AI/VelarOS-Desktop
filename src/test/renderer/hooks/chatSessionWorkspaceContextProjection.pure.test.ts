/**
 * @test-meta
 * title: 工作区 context 视图投影
 * summary: 渲染层 · 状态：active context 与顶层视图的单向派生、切换 round-trip 不丢内容。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { ChatMessage } from '@velaros/core/types'

import { makeTextBlock } from '../../../renderer/src/hooks/chat/state/session/chatSessionFactories'
import {
  createSession,
  selectSessionWorkspaceContext,
} from '../../../renderer/src/hooks/chat/state/session/chatSessionState'
import type { ChatSession } from '../../../renderer/src/hooks/chat/runtime/models/chatTypes'

function createMessage(id: string, role: ChatMessage['role'], timestamp: number): ChatMessage {
  return { id, role, blocks: [makeTextBlock(`${role}:${id}`)], timestamp }
}

/** active=ctx-beta 的双 context 会话，顶层视图镜像 beta。 */
function buildTwoContextSession(): ChatSession {
  const base = createSession('session-1', 100)
  const template = base.workspaceContexts[0]!
  const alphaMessages = [createMessage('alpha-1', 'user', 1_000)]
  const betaMessages = [createMessage('beta-1', 'user', 1_200)]
  return {
    ...base,
    activeWorkspaceContextId: 'ctx-beta',
    messages: betaMessages,
    workspaceContexts: [
      { ...template, id: 'ctx-alpha', title: 'Alpha', rootPath: '/repo/alpha', messages: alphaMessages },
      { ...template, id: 'ctx-beta', title: 'Beta', rootPath: '/repo/beta', messages: betaMessages },
    ],
  }
}

test('已提交的顶层视图改动在切走再切回后保留（committed edit round-trip）', () => {
  const session = buildTwoContextSession()
  const activeContext = session.workspaceContexts.find((context) => context.id === 'ctx-beta')!

  // 真实写入会推进 updatedAt（updateSessionWorkspaceContext 的语义）；
  // 切走再切回，beta 的改动必须完整保留，且不得污染 alpha。
  const mutated: ChatSession = {
    ...session,
    updatedAt: activeContext.updatedAt + 1,
    messages: [...session.messages, createMessage('beta-2', 'assistant', 1_300)],
  }

  const afterSwitchAway = selectSessionWorkspaceContext(mutated, 'ctx-alpha')
  const afterSwitchBack = selectSessionWorkspaceContext(afterSwitchAway, 'ctx-beta')

  assert.deepEqual(
    afterSwitchBack.messages.map((message) => message.id),
    ['beta-1', 'beta-2']
  )
  assert.deepEqual(
    afterSwitchBack.workspaceContexts
      .find((context) => context.id === 'ctx-beta')
      ?.messages.map((message) => message.id),
    ['beta-1', 'beta-2']
  )
  // 切走的 alpha 不应被 beta 的改动污染（无串台/篡位）。
  assert.deepEqual(
    afterSwitchAway.messages.map((message) => message.id),
    ['alpha-1']
  )
})

test('多个视图字段切换 round-trip 全部保留（单字段清单对称性）', () => {
  const session = buildTwoContextSession()
  const activeContext = session.workspaceContexts.find((context) => context.id === 'ctx-beta')!

  const mutated: ChatSession = {
    ...session,
    updatedAt: activeContext.updatedAt + 1,
    selectedModel: 'custom-model-x',
    messageRunMarkers: [
      {
        messageId: 'beta-1',
        status: 'completed',
        detail: null,
        turnCount: 2,
        turnKind: 'turn',
        timestamp: 1_300,
      },
    ],
    messages: [...session.messages, createMessage('beta-2', 'assistant', 1_300)],
  }

  const roundTripped = selectSessionWorkspaceContext(
    selectSessionWorkspaceContext(mutated, 'ctx-alpha'),
    'ctx-beta'
  )

  assert.equal(roundTripped.selectedModel, 'custom-model-x')
  assert.deepEqual(
    roundTripped.messageRunMarkers.map((marker) => marker.messageId),
    ['beta-1']
  )
  assert.deepEqual(
    roundTripped.messages.map((message) => message.id),
    ['beta-1', 'beta-2']
  )
})
