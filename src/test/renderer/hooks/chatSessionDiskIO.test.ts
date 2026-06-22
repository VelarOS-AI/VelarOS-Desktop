/**
 * @test-meta
 * title: Chat session disk IO
 * summary: 渲染层 · 聊天：验证磁盘 hydrate 边界不会恢复旧版非隔离会话。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { afterEach, test } from 'bun:test'

import { Result } from '@velaros/core/result'

import { rendererIpc } from '../../../renderer/src/ipc'
import { loadAllSessionsFromDisk } from '../../../renderer/src/hooks/chat/state/session/chatSessionDiskIO'
import { createFreshSession } from '../../../renderer/src/hooks/chat/state/session/chatSessionFactories'

const originalLoadAllSessionStates = rendererIpc.chat.loadAllSessionStates
const originalReconcileWorkspaceCrewSession = rendererIpc.chat.reconcileWorkspaceCrewSession

afterEach(() => {
  rendererIpc.chat.loadAllSessionStates = originalLoadAllSessionStates
  rendererIpc.chat.reconcileWorkspaceCrewSession = originalReconcileWorkspaceCrewSession
})

function createLegacyNonIsolatedSessionJson(sessionId: string): string {
  const session = {
    ...createFreshSession({
      id: sessionId,
      createdAt: 100,
      projectRef: '/repo-legacy',
    }),
    messages: [
      {
        id: 'legacy-message',
        role: 'user',
        blocks: [{ type: 'text', text: 'legacy transcript' }],
        timestamp: 100,
      },
    ],
  } as Record<string, unknown>

  delete session.activeWorkspaceContextId
  delete session.workspaceContexts

  return JSON.stringify(session)
}

test('loadAllSessionsFromDisk hides snapshots without isolated workspace metadata', async () => {
  rendererIpc.chat.loadAllSessionStates = async () =>
    Result.ok([
      {
        sessionId: 'session-legacy',
        data: createLegacyNonIsolatedSessionJson('session-legacy'),
      },
    ])
  rendererIpc.chat.reconcileWorkspaceCrewSession = async () => Result.ok(undefined as any)

  const restored = await loadAllSessionsFromDisk()

  assert.equal(restored, null)
})
