/**
 * @test-meta
 * title: 聊天会话持久化策略
 * summary: 渲染层 · 钩子钩子：关键会话结构变更需要即时落盘，避免热更新或重启丢失当前轮次。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'

import type { ChatSession } from '../../../renderer/src/hooks/chat/runtime/models/chatTypes'
import {
  createFreshSession,
  createWorkspaceContext,
  makeTextBlock,
} from '../../../renderer/src/hooks/chat/state/session/chatSessionFactories'
import {
  planImmediateChatSessionPersistence,
} from '../../../renderer/src/hooks/chat/state/session/chatSessionPersistencePolicy.pure'

function withMessage(session: ChatSession, text: string): ChatSession {
  return {
    ...session,
    updatedAt: 200,
    isStreaming: true,
    runtime: {
      ...session.runtime,
      status: 'running',
      lastRunStartedAt: 200,
    },
    messages: [
      {
        id: 'msg-user-1',
        role: 'user',
        blocks: [makeTextBlock(text)],
        timestamp: 200,
      },
    ],
  }
}

test('immediate persistence baselines restored sessions without rewriting them', () => {
  const restored = withMessage(
    createFreshSession({
      id: 'session-restored',
      createdAt: 100,
      kind: 'chat',
    }),
    'already on disk'
  )

  const plan = planImmediateChatSessionPersistence([restored], {}, { baselineOnly: true })

  assert.deepEqual(plan.sessions.map((session) => session.id), [])
  assert.notEqual(plan.fingerprints[restored.id], undefined)
})

test('immediate persistence writes when an existing placeholder receives a user message', () => {
  const placeholder = createFreshSession({
    id: 'session-1',
    createdAt: 100,
    kind: 'chat',
  })
  const baseline = planImmediateChatSessionPersistence([placeholder], {}, { baselineOnly: true })
  const pendingRun = withMessage(placeholder, 'keep this after hot reload')

  const plan = planImmediateChatSessionPersistence([pendingRun], baseline.fingerprints)

  assert.deepEqual(plan.sessions.map((session) => session.id), ['session-1'])
})

test('immediate persistence ignores token-only updates for the same last message', () => {
  const base = withMessage(
    createFreshSession({
      id: 'session-1',
      createdAt: 100,
      kind: 'chat',
    }),
    'hello'
  )
  const assistant: ChatSession = {
    ...base,
    messages: [
      ...base.messages,
      {
        id: 'msg-assistant-1',
        role: 'assistant',
        blocks: [makeTextBlock('partial')],
        timestamp: 300,
      },
    ],
  }
  const baseline = planImmediateChatSessionPersistence([assistant], {}, { baselineOnly: true })
  const tokenOnlyUpdate: ChatSession = {
    ...assistant,
    updatedAt: 301,
    messages: assistant.messages.map((message) =>
      message.id === 'msg-assistant-1'
        ? {
            ...message,
            blocks: [makeTextBlock('partial plus one token')],
          }
        : message
    ),
  }

  const plan = planImmediateChatSessionPersistence([tokenOnlyUpdate], baseline.fingerprints)

  assert.deepEqual(plan.sessions.map((session) => session.id), [])
})

test('immediate persistence writes when workspace crew run projection changes', () => {
  const base = withMessage(
    createFreshSession({
      id: 'session-crew',
      createdAt: 100,
      kind: 'chat',
    }),
    'coordinate work'
  )
  const baseline = planImmediateChatSessionPersistence([base], {}, { baselineOnly: true })
  const withCrewRun: ChatSession = {
    ...base,
    crewAgentRuns: [
      {
        runId: 'run-b',
        parentCrewSessionId: 'session-crew',
        instanceId: 'project-b',
        laneSourceSessionId: 'session-crew:workspace-lane:project-b',
        runKind: 'background',
        spaceKind: WorkspaceSpaceKind.Project,
        workspaceRoot: '/repo/b',
        title: 'Project B delegate',
        runStatus: 'running',
        lastEnvelopeStatus: 'running',
        createdAt: 200,
        updatedAt: 250,
        transcriptRef: 'chat-session:session-crew:workspace-lane:project-b',
        debugRef: 'chat-debug:session-crew:workspace-lane:project-b',
        artifactRefs: [],
      },
    ],
  }

  const plan = planImmediateChatSessionPersistence([withCrewRun], baseline.fingerprints)

  assert.deepEqual(plan.sessions.map((session) => session.id), ['session-crew'])
})

test('immediate persistence writes when non-active workspace context crew run changes', () => {
  const base = withMessage(
    createFreshSession({
      id: 'session-context-crew',
      createdAt: 100,
      kind: 'chat',
      projectRef: '/repo/a',
    }),
    'coordinate work'
  )
  const contextB = createWorkspaceContext({
    id: 'ctx-b',
    createdAt: 150,
    rootPath: '/repo/b',
    title: 'Project B',
  })
  const baselineSession: ChatSession = {
    ...base,
    workspaceContexts: [...base.workspaceContexts, contextB],
  }
  const baseline = planImmediateChatSessionPersistence([baselineSession], {}, { baselineOnly: true })
  const withContextCrewRun: ChatSession = {
    ...baselineSession,
    workspaceContexts: baselineSession.workspaceContexts.map((context) =>
      context.id === 'ctx-b'
        ? {
            ...context,
            crewAgentRuns: [
              {
                runId: 'run-b',
                parentCrewSessionId: 'session-context-crew',
                instanceId: 'project-b',
                laneSourceSessionId: 'session-context-crew:workspace-lane:project-b',
                runKind: 'background',
                spaceKind: WorkspaceSpaceKind.Project,
                workspaceRoot: '/repo/b',
                title: 'Project B delegate',
                runStatus: 'running',
                lastEnvelopeStatus: 'running',
                createdAt: 200,
                updatedAt: 250,
                transcriptRef: 'chat-session:session-context-crew:workspace-lane:project-b',
                debugRef: 'chat-debug:session-context-crew:workspace-lane:project-b',
                artifactRefs: [],
              },
            ],
          }
        : context
    ),
  }

  const plan = planImmediateChatSessionPersistence([withContextCrewRun], baseline.fingerprints)

  assert.deepEqual(plan.sessions.map((session) => session.id), ['session-context-crew'])
})
