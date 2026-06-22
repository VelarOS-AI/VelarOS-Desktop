/**
 * @test-meta
 * title: 聊天工作区文件变更同步
 * summary: 渲染层 · 聊天 runtime：工作区文件变更事件只刷新相关会话的工作区版本。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { SystemWorkspaceFilesChangedEvent } from '@velaros/core/types'

import { applyWorkspaceFilesChangedToChatState } from '../../../renderer/src/hooks/chat/runtime/hooks/useChat/useChatWorkspaceFilesChangedSync'
import { createSession } from '../../../renderer/src/hooks/chat/state/session/chatSessionFactories'
import { selectSessionWorkspaceContext } from '../../../renderer/src/hooks/chat/state/session/chatSessionState'

test('workspace files changed events bump only matching chat sessions', () => {
  const sessionA = createSession('session-a', 1)
  const sessionB = createSession('session-b', 1)
  const event: SystemWorkspaceFilesChangedEvent = {
    kind: 'velaros.systemWorkspaceFilesChanged',
    source: 'file-change-transaction',
    rootPath: '/repo',
    paths: ['src/app.ts'],
    sessionIds: ['session-a'],
    changedAt: 123,
  }

  const next = applyWorkspaceFilesChangedToChatState(
    { sessions: [sessionA, sessionB], activeSessionId: 'session-a' },
    event
  )

  assert.equal(next.sessions.find((session) => session.id === 'session-a')?.workspaceVersion, 1)
  assert.equal(next.sessions.find((session) => session.id === 'session-b')?.workspaceVersion, 0)
})

test('workspace files changed events bump the matching workspace context by root path', () => {
  const base = createSession('session-context-files', 1)
  const template = base.workspaceContexts[0]
  const session = {
    ...base,
    activeWorkspaceContextId: 'ctx-beta',
    projectRef: '/repo-beta',
    workspaceVersion: 10,
    workspaceContexts: [
      {
        ...template,
        id: 'ctx-alpha',
        title: 'alpha',
        rootPath: '/repo-alpha',
        workspaceVersion: 2,
      },
      {
        ...template,
        id: 'ctx-beta',
        title: 'beta',
        rootPath: '/repo-beta',
        workspaceVersion: 10,
      },
    ],
  }
  const event: SystemWorkspaceFilesChangedEvent = {
    kind: 'velaros.systemWorkspaceFilesChanged',
    source: 'file-change-transaction',
    rootPath: '/repo-alpha',
    paths: ['src/app.ts'],
    sessionIds: ['session-context-files'],
    changedAt: 123,
  }

  const next = applyWorkspaceFilesChangedToChatState(
    { sessions: [session], activeSessionId: 'session-context-files' },
    event
  )
  const nextSession = next.sessions[0]
  const alphaContext = nextSession.workspaceContexts.find((context) => context.id === 'ctx-alpha')

  assert.equal(nextSession.workspaceVersion, 10)
  assert.equal(alphaContext?.workspaceVersion, 3)
  assert.equal(selectSessionWorkspaceContext(nextSession, 'ctx-alpha').workspaceVersion, 3)
})

test('workspace files changed events without matching sessions keep state identity', () => {
  const state = {
    sessions: [createSession('session-a', 1)],
    activeSessionId: 'session-a',
  }
  const event: SystemWorkspaceFilesChangedEvent = {
    kind: 'velaros.systemWorkspaceFilesChanged',
    source: 'file-change-transaction',
    rootPath: '/repo',
    paths: ['src/app.ts'],
    sessionIds: ['session-b'],
    changedAt: 123,
  }

  assert.equal(applyWorkspaceFilesChangedToChatState(state, event), state)
})

test('filesystem watcher events do not double bump chat workspace versions', () => {
  const state = {
    sessions: [createSession('session-a', 1)],
    activeSessionId: 'session-a',
  }
  const event: SystemWorkspaceFilesChangedEvent = {
    kind: 'velaros.systemWorkspaceFilesChanged',
    source: 'filesystem-watch',
    rootPath: '/repo',
    paths: ['src/app.ts'],
    sessionIds: ['session-a'],
    changedAt: 123,
  }

  assert.equal(applyWorkspaceFilesChangedToChatState(state, event), state)
})
