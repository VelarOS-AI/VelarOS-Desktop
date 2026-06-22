/**
 * @test-meta
 * title: Chat message paging
 * summary: 渲染层 · 聊天：验证向上翻页加载旧消息会写回当前 workspace context。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  applyOlderMessagesToWorkspaceContext,
  createMessagePagingScopeKey,
  isMessagePagingScopeLoading,
  shouldStartMessagePagingRequest,
} from '../../../renderer/src/hooks/chat/runtime/hooks/useChatMessagePaging'
import type { ChatSession } from '../../../renderer/src/hooks/chat/runtime/models/chatTypes'
import {
  createFreshSession,
  makeTextBlock,
} from '../../../renderer/src/hooks/chat/state/session/chatSessionFactories'
import { selectSessionWorkspaceContext } from '../../../renderer/src/hooks/chat/state/session/chatSessionState'

function message(id: string): ChatSession['messages'][number] {
  return {
    id,
    role: 'user',
    blocks: [makeTextBlock(id)],
    timestamp: 100,
  }
}

test('older message paging prepends into the active workspace context projection', () => {
  const base = createFreshSession({
    id: 'session-paging-context',
    createdAt: 100,
    projectRef: '/repo-alpha',
  })
  const template = base.workspaceContexts[0]!
  const session: ChatSession = {
    ...base,
    activeWorkspaceContextId: 'ctx-beta',
    projectRef: '/repo-beta',
    messages: [message('beta-new')],
    messagePaging: { loadedFromIndex: 70, totalCount: 120 },
    workspaceContexts: [
      {
        ...template,
        id: 'ctx-alpha',
        rootPath: '/repo-alpha',
        messages: [message('alpha-new')],
        messagePaging: { loadedFromIndex: 40, totalCount: 80 },
      },
      {
        ...template,
        id: 'ctx-beta',
        rootPath: '/repo-beta',
        messages: [message('beta-new')],
        messagePaging: { loadedFromIndex: 70, totalCount: 120 },
      },
    ],
  }

  const next = applyOlderMessagesToWorkspaceContext(session, {
    olderMessages: [message('beta-old')],
    loadedFromIndex: 30,
    hasMore: true,
  })

  assert.deepEqual(next.messages.map((entry) => entry.id), ['beta-old', 'beta-new'])
  assert.deepEqual(next.messagePaging, { loadedFromIndex: 30, totalCount: 120 })

  const beta = selectSessionWorkspaceContext(next, 'ctx-beta')
  assert.deepEqual(beta.messages.map((entry) => entry.id), ['beta-old', 'beta-new'])
  assert.deepEqual(beta.messagePaging, { loadedFromIndex: 30, totalCount: 120 })

  const alpha = selectSessionWorkspaceContext(next, 'ctx-alpha')
  assert.deepEqual(alpha.messages.map((entry) => entry.id), ['alpha-new'])
  assert.deepEqual(alpha.messagePaging, { loadedFromIndex: 40, totalCount: 80 })
})

test('older message paging uses the request workspace context after active context switches', () => {
  const base = createFreshSession({
    id: 'session-paging-race',
    createdAt: 100,
    projectRef: '/repo-alpha',
  })
  const template = base.workspaceContexts[0]!
  const sessionAfterSwitch: ChatSession = {
    ...base,
    activeWorkspaceContextId: 'ctx-alpha',
    projectRef: '/repo-alpha',
    messages: [message('alpha-new')],
    messagePaging: { loadedFromIndex: 40, totalCount: 80 },
    workspaceContexts: [
      {
        ...template,
        id: 'ctx-alpha',
        rootPath: '/repo-alpha',
        messages: [message('alpha-new')],
        messagePaging: { loadedFromIndex: 40, totalCount: 80 },
      },
      {
        ...template,
        id: 'ctx-beta',
        rootPath: '/repo-beta',
        messages: [message('beta-new')],
        messagePaging: { loadedFromIndex: 70, totalCount: 120 },
      },
    ],
  }

  const next = applyOlderMessagesToWorkspaceContext(sessionAfterSwitch, {
    workspaceContextId: 'ctx-beta',
    olderMessages: [message('beta-old')],
    loadedFromIndex: 30,
    hasMore: true,
  })

  const alpha = selectSessionWorkspaceContext(next, 'ctx-alpha')
  assert.deepEqual(alpha.messages.map((entry) => entry.id), ['alpha-new'])
  assert.deepEqual(alpha.messagePaging, { loadedFromIndex: 40, totalCount: 80 })

  const beta = selectSessionWorkspaceContext(next, 'ctx-beta')
  assert.deepEqual(beta.messages.map((entry) => entry.id), ['beta-old', 'beta-new'])
  assert.deepEqual(beta.messagePaging, { loadedFromIndex: 30, totalCount: 120 })
})

test('message paging loading and in-flight state is scoped per workspace context', () => {
  const betaScope = createMessagePagingScopeKey('session-1', 'ctx-beta')
  const loadingScopes = new Set([betaScope])
  const inFlightScopes = new Set([betaScope])

  assert.equal(isMessagePagingScopeLoading(loadingScopes, 'session-1', 'ctx-beta'), true)
  assert.equal(isMessagePagingScopeLoading(loadingScopes, 'session-1', 'ctx-alpha'), false)
  assert.equal(shouldStartMessagePagingRequest(inFlightScopes, 'session-1', 'ctx-beta'), false)
  assert.equal(shouldStartMessagePagingRequest(inFlightScopes, 'session-1', 'ctx-alpha'), true)
})
