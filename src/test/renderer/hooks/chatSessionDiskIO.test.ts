/**
 * @test-meta
 * title: Chat session disk IO
 * summary: 渲染层 · 聊天：验证 v5 扁平会话可恢复，缺失 id 的损坏快照被忽略。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { afterEach, test } from 'bun:test'

import { Result } from '@velaros/core/result'

import { loadAllSessionsFromDisk } from '../../../renderer/src/hooks/chat/state/session/chatSessionDiskIO'
import { createSession } from '../../../renderer/src/hooks/chat/state/session/chatSessionFactories'
import { rendererIpc } from '../../../renderer/src/ipc'

const originalLoadAllSessionStates = rendererIpc.chat.loadAllSessionStates
const originalReconcileWorkspaceCrewSession = rendererIpc.chat.reconcileWorkspaceCrewSession

afterEach(() => {
  rendererIpc.chat.loadAllSessionStates = originalLoadAllSessionStates
  rendererIpc.chat.reconcileWorkspaceCrewSession = originalReconcileWorkspaceCrewSession
})

function createFlatSessionJson(sessionId: string): string {
  const session = {
    ...createSession({
      id: sessionId,
      createdAt: 100,
      projectRef: '/repo-flat',
    }),
    messages: [
      {
        id: 'flat-message',
        role: 'user',
        blocks: [{ type: 'text', text: 'flat transcript' }],
        timestamp: 100,
      },
    ],
  } as Record<string, unknown>

  // v5 扁平会话：成员即工作区，不再有内嵌 workspaceContexts / activeMemberSessionId。
  delete session.activeMemberSessionId
  delete session.workspaceContexts

  return JSON.stringify(session)
}

test('loadAllSessionsFromDisk restores flat v5 sessions without embedded workspace contexts', async () => {
  rendererIpc.chat.loadAllSessionStates = async () =>
    Result.ok([
      {
        sessionId: 'session-flat',
        data: createFlatSessionJson('session-flat'),
      },
    ])
  rendererIpc.chat.reconcileWorkspaceCrewSession = async () => Result.ok(undefined as any)

  const restored = await loadAllSessionsFromDisk()

  assert.ok(restored)
  assert.equal(restored.sessions.length, 1)
  assert.equal(restored.sessions[0]!.id, 'session-flat')
})

test('loadAllSessionsFromDisk ignores corrupt snapshots without a session id', async () => {
  rendererIpc.chat.loadAllSessionStates = async () =>
    Result.ok([
      {
        sessionId: 'session-corrupt',
        data: JSON.stringify({ messages: [], title: 'no id' }),
      },
    ])
  rendererIpc.chat.reconcileWorkspaceCrewSession = async () => Result.ok(undefined as any)

  const restored = await loadAllSessionsFromDisk()

  assert.equal(restored, null)
})
