/**
 * @test-meta
 * title: 聊天运行模型回退同步
 * summary: 渲染层 · 纯函数：同一 session 多 workspace context 下，后台流的模型回退不污染当前可见 context。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { StreamTurnContextPayload } from '@velaros/core/types'

import { applyRuntimeModelFallbackToSession } from '../../../renderer/src/hooks/chat/runtime/hooks/useChat/useChatRuntimeModelCallbacks'
import {
  createSession,
  createWorkspaceContext,
} from '../../../renderer/src/hooks/chat/state/session/chatSessionFactories'
import { updateSessionWorkspaceContextProjection } from '../../../renderer/src/hooks/chat/state/session/chatSessionState'

type RuntimeModel = NonNullable<StreamTurnContextPayload['roleRuntimeModel']>

function createRuntimeModel(overrides: Partial<RuntimeModel> = {}): RuntimeModel {
  return {
    provider: 'openai',
    model: 'gpt-fallback',
    contextWindow: 128000,
    resolutionSource: 'chat-config',
    resolutionTrace: [{ provider: 'openai', model: 'gpt-fallback', status: 'selected' }],
    fallbackReason: 'requested model unavailable',
    ...overrides,
  }
}

test('runtime model fallback from an inactive workspace context does not update visible session model', () => {
  const alpha = createWorkspaceContext({ id: 'ctx-alpha', rootPath: '/repo/alpha' })
  const beta = createWorkspaceContext({ id: 'ctx-beta', rootPath: '/repo/beta' })
  const session = {
    ...createSession('session-context-model', 1, undefined, 'gpt-visible'),
    activeWorkspaceContextId: beta.id,
    workspaceContexts: [alpha, beta],
    contextViewStore: {
      activeViewId: 'visible-context',
      views: [],
      maxViews: 8,
    },
  }

  const next = updateSessionWorkspaceContextProjection(session, alpha.id, (contextSession) =>
    applyRuntimeModelFallbackToSession({
      session: contextSession,
      runtimeModel: createRuntimeModel({ provider: 'anthropic', model: 'claude-alpha-fallback' }),
      currentProvider: 'openai',
    })
  )
  const alphaContext = next.workspaceContexts.find((context) => context.id === alpha.id)

  assert.equal(next.selectedModel, 'gpt-visible')
  assert.equal(next.contextViewStore.activeViewId, 'visible-context')
  assert.equal(alphaContext?.selectedProvider, 'anthropic')
  assert.equal(alphaContext?.selectedModel, 'claude-alpha-fallback')
})

test('runtime model fallback from the active workspace context updates the visible session model', () => {
  const alpha = createWorkspaceContext({ id: 'ctx-alpha', rootPath: '/repo/alpha' })
  const session = {
    ...createSession('session-active-model', 1, undefined, 'gpt-visible'),
    activeWorkspaceContextId: alpha.id,
    workspaceContexts: [alpha],
    contextViewStore: {
      activeViewId: 'visible-context',
      views: [],
      maxViews: 8,
    },
  }

  const next = applyRuntimeModelFallbackToSession({
    session,
    runtimeModel: createRuntimeModel({ provider: 'anthropic', model: 'claude-fallback' }),
    currentProvider: 'openai',
  })

  assert.equal(next.selectedProvider, 'anthropic')
  assert.equal(next.selectedModel, 'claude-fallback')
  assert.equal(next.contextViewStore.activeViewId, null)
})
