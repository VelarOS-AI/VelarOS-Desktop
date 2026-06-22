/**
 * @test-meta
 * title: 聊天会话类型
 * summary: 渲染层 · 钩子钩子：聊天会话类型的状态流转、副作用与生命周期。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import type { ChatSessionContextView } from '@velaros/core/types'

import {
  applyGeneratedContextTitle,
  normalizeManualSessionTitle,
} from '../../../renderer/src/hooks/chat/runtime/hooks/useChat/pure'
import type {
  ChatSession,
  ChatState,
  StoredChatSession,
} from '../../../renderer/src/hooks/chat/runtime/models/chatTypes'
import {
  createFreshSession,
  createSession,
  createWorkspaceContext,
  makeTextBlock,
} from '../../../renderer/src/hooks/chat/state/session/chatSessionFactories'
import {
  canSelectSessionWorkspaceContext,
  chooseRestoredChatSessionsForStartup,
  getMostRecentSessionByKind,
  getPersistableChatSessionsForDisk,
  restoreSessionFromDisk,
  selectOrCreateSessionProjectWorkspaceContext,
  selectSessionWorkspaceContext,
  serializeSessionForDisk,
  serializeSessionForDiskSnapshot,
  sessionHasPersistableConversation,
  syncSessionActiveWorkspaceContext,
  updateSessionWorkspaceContextProjection,
} from '../../../renderer/src/hooks/chat/state/session/chatSessionPersistence'

function createCompactContextView(id: string, sessionId: string): ChatSessionContextView {
  const before = {
    estimatedTokens: 100,
    estimatedChars: 400,
    contextWindow: 1_000,
    usableContextWindow: 1_000,
    reservedOutputTokens: 0,
    tokenPercent: 10,
    payloadPercent: 10,
    percent: 10,
  }
  const after = {
    estimatedTokens: 40,
    estimatedChars: 160,
    contextWindow: 1_000,
    usableContextWindow: 1_000,
    reservedOutputTokens: 0,
    tokenPercent: 4,
    payloadPercent: 4,
    percent: 4,
  }

  return {
    id,
    parentViewId: null,
    sessionId,
    trigger: 'manual',
    createdAt: 200,
    model: 'test-model',
    sourceGraph: { sessionId, capturedAt: 190, sources: [] },
    sourceMessageCount: 1,
    sourceLastMessageId: 'alpha-existing-1',
    sourceLastMessageTimestamp: 110,
    coveredMessageCount: 1,
    messages: [{ role: 'system', content: 'compacted alpha context' }],
    estimatedBefore: before,
    estimatedAfter: after,
    removedMessages: 1,
    passes: 1,
    keptRecentTurns: 1,
    targetPercent: 70,
    usageSource: 'local-estimate',
    pipeline: {
      profile: 'auto-conservative',
      stages: [],
      budgetLanes: [],
      notes: [],
    },
    protectedEvidenceIds: [],
    droppedRanges: [],
    tokenStats: {
      before,
      after,
      source: 'local-estimate',
      confidence: 'medium',
    },
    rollbackMeta: {
      parentViewId: null,
      sourceMessageCount: 1,
      sourceLastMessageId: 'alpha-existing-1',
      sourceLastMessageTimestamp: 110,
      canRollback: true,
      invalidationReasons: [],
    },
    evidenceLedger: [],
    retrievalHandles: [],
    debugTrace: [],
  }
}

test('chat sessions keep chat and dev kinds separate', () => {
  const chatSession = createSession('chat-1', 100, 'balanced', '', 'chat')
  const devSession = createSession('dev-1', 200, 'deep', '', 'dev')
  const memorySession = createSession('memory-1', 300, 'balanced', '', 'memory')
  const state: ChatState = {
    sessions: [memorySession, devSession, chatSession],
    activeSessionId: devSession.id,
  }

  assert.equal(chatSession.kind, 'chat')
  assert.equal(devSession.kind, 'dev')
  assert.equal(memorySession.kind, 'memory')
  assert.equal(getMostRecentSessionByKind(state, 'chat')?.id, 'chat-1')
  assert.equal(getMostRecentSessionByKind(state, 'dev')?.id, 'dev-1')
  assert.equal(getMostRecentSessionByKind(state, 'memory')?.id, 'memory-1')
})

test('fresh sessions reset chip-producing configuration to defaults', () => {
  const session = createFreshSession({
    id: 'fresh-1',
    createdAt: 100,
    kind: 'chat',
  })

  assert.equal('thinkingDepth' in session, false)
  assert.equal('autoMemoryEnabled' in session, false)
  assert.equal(session.goalMode, false)
  assert.equal('permissionApprovalMode' in session, false)
  assert.equal('webSearchEnabled' in session, false)
  assert.equal('toolSurfaceProfile' in session, false)
  assert.equal('workspaceSandboxEnabled' in session, false)
  assert.equal(session.space, 'project')
  assert.equal(session.projectRef, null)
  assert.equal('runProfile' in session, false)
  assert.equal(session.selectedProvider, null)
  assert.equal(session.selectedModel, '')
})

test('fresh sessions create an isolated default workspace context', () => {
  const session = createFreshSession({
    id: 'workspace-session-1',
    createdAt: 100,
    projectRef: '/repo-alpha',
  })

  assert.equal(session.workspaceContexts.length, 1)
  const [context] = session.workspaceContexts
  assert.equal(session.activeWorkspaceContextId, context.id)
  assert.equal(context.space, 'project')
  assert.equal(context.rootPath, '/repo-alpha')
  assert.equal(context.title, 'repo-alpha')
  assert.notEqual(context.messages, session.messages)
  assert.notEqual(context.runtime, session.runtime)
  assert.notEqual(context.branches, session.branches)

  const userMessage: ChatSession['messages'][number] = {
    id: 'ctx-message-1',
    role: 'user',
    blocks: [makeTextBlock('hello from alpha')],
    timestamp: 120,
  }
  const snapshot = serializeSessionForDiskSnapshot({
    ...session,
    messages: [userMessage],
    workspaceContexts: [
      {
        ...context,
        messages: [userMessage],
      },
    ],
  })

  assert.equal(snapshot.version, 4)
  assert.equal((snapshot.session as any).activeWorkspaceContextId, context.id)
  assert.deepEqual((snapshot.session as any).workspaceContexts[0].messages, [])
  assert.ok(
    snapshot.timelines.some(
      (timeline) =>
        timeline.key === `workspace:${context.id}:branch:${context.activeBranchId}` &&
        timeline.messages[0]?.id === 'ctx-message-1'
    )
  )
})

test('disk restore projects the active workspace context into the visible session', () => {
  const base = createFreshSession({
    id: 'workspace-restore-1',
    createdAt: 100,
    projectRef: '/repo-alpha',
  })
  const template = base.workspaceContexts[0]
  const alphaMessage: ChatSession['messages'][number] = {
    id: 'alpha-message-1',
    role: 'user',
    blocks: [makeTextBlock('alpha')],
    timestamp: 110,
  }
  const betaMessage: ChatSession['messages'][number] = {
    id: 'beta-message-1',
    role: 'assistant',
    blocks: [makeTextBlock('beta')],
    timestamp: 120,
  }

  const restored = restoreSessionFromDisk({
    ...base,
    activeWorkspaceContextId: 'ctx-beta',
    selectedProvider: 'openai',
    selectedModel: 'gpt-alpha',
    workspaceContexts: [
      {
        ...template,
        id: 'ctx-alpha',
        title: 'alpha',
        rootPath: '/repo-alpha',
        selectedProvider: 'openai',
        selectedModel: 'gpt-alpha',
        messages: [alphaMessage],
      },
      {
        ...template,
        id: 'ctx-beta',
        title: 'beta',
        rootPath: '/repo-beta',
        selectedProvider: 'anthropic',
        selectedModel: 'claude-beta',
        messages: [betaMessage],
        runtime: {
          ...template.runtime,
          completedTurns: 7,
        },
      },
    ],
    messages: [alphaMessage],
  } as StoredChatSession)

  assert.equal(restored.activeWorkspaceContextId, 'ctx-beta')
  assert.equal(restored.projectRef, '/repo-beta')
  assert.equal(restored.selectedProvider, 'anthropic')
  assert.equal(restored.selectedModel, 'claude-beta')
  assert.equal(restored.messages[0]?.id, 'beta-message-1')
  assert.equal(restored.runtime.completedTurns, 7)
  assert.deepEqual(
    restored.workspaceContexts.map((context) => [
      context.id,
      context.selectedProvider,
      context.selectedModel,
      context.messages[0]?.id,
    ]),
    [
      ['ctx-alpha', 'openai', 'gpt-alpha', 'alpha-message-1'],
      ['ctx-beta', 'anthropic', 'claude-beta', 'beta-message-1'],
    ]
  )
  assert.deepEqual(
    (JSON.parse(serializeSessionForDisk(restored)) as StoredChatSession).workspaceContexts?.map(
      (context) => [context.id, context.selectedProvider, context.selectedModel]
    ),
    [
      ['ctx-alpha', 'openai', 'gpt-alpha'],
      ['ctx-beta', 'anthropic', 'claude-beta'],
    ]
  )
})

test('disk restore rejects snapshots without isolated workspace context metadata', () => {
  const legacySession = {
    ...createFreshSession({ id: 'legacy-non-isolated', createdAt: 100 }),
    messages: [
      {
        id: 'legacy-message-1',
        role: 'user',
        blocks: [makeTextBlock('legacy transcript')],
        timestamp: 110,
      },
    ],
  } as Partial<StoredChatSession>
  delete legacySession.activeWorkspaceContextId
  delete legacySession.workspaceContexts

  assert.throws(
    () => restoreSessionFromDisk(legacySession as StoredChatSession),
    /isolated workspace context metadata/u
  )
})

test('workspace context projection helpers do not synthesize missing contexts', () => {
  const base = createFreshSession({ id: 'workspace-missing-context', createdAt: 100 })
  const malformed: ChatSession = {
    ...base,
    activeWorkspaceContextId: 'ctx-missing',
    workspaceContexts: [],
    messages: [
      {
        id: 'top-level-message',
        role: 'user',
        blocks: [makeTextBlock('top level only')],
        timestamp: 120,
      },
    ],
  }
  let updaterCalled = false

  const synced = syncSessionActiveWorkspaceContext(malformed)
  const selected = selectSessionWorkspaceContext(malformed, 'ctx-missing')
  const updated = updateSessionWorkspaceContextProjection(malformed, 'ctx-missing', (session) => {
    updaterCalled = true
    return {
      ...session,
      messages: [],
    }
  })

  assert.deepEqual(synced.workspaceContexts, [])
  assert.deepEqual(selected.workspaceContexts, [])
  assert.deepEqual(updated.workspaceContexts, [])
  assert.equal(updated.messages[0]?.id, 'top-level-message')
  assert.equal(updaterCalled, false)
})

test('workspace context switching preserves the outgoing visible projection', () => {
  const base = createFreshSession({
    id: 'workspace-switch-1',
    createdAt: 100,
    projectRef: '/repo-alpha',
  })
  const template = base.workspaceContexts[0]
  const alphaLiveMessage: ChatSession['messages'][number] = {
    id: 'alpha-live-1',
    role: 'user',
    blocks: [makeTextBlock('alpha live')],
    timestamp: 130,
  }
  const betaMessage: ChatSession['messages'][number] = {
    id: 'beta-visible-1',
    role: 'assistant',
    blocks: [makeTextBlock('beta visible')],
    timestamp: 140,
  }
  const session: ChatSession = {
    ...base,
    activeWorkspaceContextId: 'ctx-alpha',
    messages: [alphaLiveMessage],
    projectRef: '/repo-alpha',
    workspaceContexts: [
      {
        ...template,
        id: 'ctx-alpha',
        title: 'alpha',
        rootPath: '/repo-alpha',
        messages: [],
      },
      {
        ...template,
        id: 'ctx-beta',
        title: 'beta',
        rootPath: '/repo-beta',
        messages: [betaMessage],
      },
    ],
  }

  const switched = selectSessionWorkspaceContext(session, 'ctx-beta')
  const alphaContext = switched.workspaceContexts.find((context) => context.id === 'ctx-alpha')

  assert.equal(switched.activeWorkspaceContextId, 'ctx-beta')
  assert.equal(switched.projectRef, '/repo-beta')
  assert.equal(switched.messages[0]?.id, 'beta-visible-1')
  assert.equal(alphaContext?.messages[0]?.id, 'alpha-live-1')
})

test('workspace context switching preserves model selection per context', () => {
  const base = createFreshSession({
    id: 'workspace-model-switch-1',
    createdAt: 100,
    projectRef: '/repo-alpha',
  })
  const template = base.workspaceContexts[0]
  const session: ChatSession = {
    ...base,
    activeWorkspaceContextId: 'ctx-alpha',
    selectedProvider: 'openai',
    selectedModel: 'gpt-alpha',
    projectRef: '/repo-alpha',
    workspaceContexts: [
      {
        ...template,
        id: 'ctx-alpha',
        title: 'alpha',
        rootPath: '/repo-alpha',
      } as ChatSession['workspaceContexts'][number],
      {
        ...template,
        id: 'ctx-beta',
        title: 'beta',
        rootPath: '/repo-beta',
        selectedProvider: 'anthropic',
        selectedModel: 'claude-beta',
      } as ChatSession['workspaceContexts'][number],
    ],
  }

  const switched = selectSessionWorkspaceContext(session, 'ctx-beta')
  const alphaContext = switched.workspaceContexts.find((context) => context.id === 'ctx-alpha')

  assert.equal(switched.selectedProvider, 'anthropic')
  assert.equal(switched.selectedModel, 'claude-beta')
  assert.equal(alphaContext?.selectedProvider, 'openai')
  assert.equal(alphaContext?.selectedModel, 'gpt-alpha')
})

test('disk restore preserves explicit default model selection inside workspace contexts', () => {
  const base = createFreshSession({
    id: 'workspace-default-model-restore-1',
    createdAt: 100,
    projectRef: '/repo-alpha',
  })
  const template = base.workspaceContexts[0]

  const restored = restoreSessionFromDisk({
    ...base,
    activeWorkspaceContextId: 'ctx-beta',
    selectedProvider: 'openai',
    selectedModel: 'gpt-alpha',
    workspaceContexts: [
      {
        ...template,
        id: 'ctx-alpha',
        title: 'alpha',
        rootPath: '/repo-alpha',
        selectedProvider: 'openai',
        selectedModel: 'gpt-alpha',
      },
      {
        ...template,
        id: 'ctx-beta',
        title: 'beta',
        rootPath: '/repo-beta',
        selectedProvider: null,
        selectedModel: '',
      },
    ],
  } as StoredChatSession)

  assert.equal(restored.selectedProvider, null)
  assert.equal(restored.selectedModel, '')
})

test('workspace context switching preserves goal mode per context', () => {
  const base = createFreshSession({
    id: 'workspace-goal-mode-switch-1',
    createdAt: 100,
    projectRef: '/repo-alpha',
    goalMode: true,
  })
  const template = base.workspaceContexts[0]
  const session: ChatSession = {
    ...base,
    activeWorkspaceContextId: 'ctx-alpha',
    goalMode: true,
    projectRef: '/repo-alpha',
    workspaceContexts: [
      {
        ...template,
        id: 'ctx-alpha',
        title: 'alpha',
        rootPath: '/repo-alpha',
        goalMode: true,
      } as ChatSession['workspaceContexts'][number],
      {
        ...template,
        id: 'ctx-beta',
        title: 'beta',
        rootPath: '/repo-beta',
        goalMode: false,
      } as ChatSession['workspaceContexts'][number],
    ],
  }

  const switched = selectSessionWorkspaceContext(session, 'ctx-beta')
  const alphaContext = switched.workspaceContexts.find((context) => context.id === 'ctx-alpha')

  assert.equal(switched.goalMode, false)
  assert.equal(alphaContext?.goalMode, true)
})

test('disk restore preserves explicit default goal mode inside workspace contexts', () => {
  const base = createFreshSession({
    id: 'workspace-default-goal-restore-1',
    createdAt: 100,
    projectRef: '/repo-alpha',
    goalMode: true,
  })
  const template = base.workspaceContexts[0]

  const restored = restoreSessionFromDisk({
    ...base,
    activeWorkspaceContextId: 'ctx-beta',
    goalMode: true,
    workspaceContexts: [
      {
        ...template,
        id: 'ctx-alpha',
        title: 'alpha',
        rootPath: '/repo-alpha',
        goalMode: true,
      },
      {
        ...template,
        id: 'ctx-beta',
        title: 'beta',
        rootPath: '/repo-beta',
        goalMode: false,
      },
    ],
  } as StoredChatSession)

  assert.equal(restored.goalMode, false)
})

test('workspace context switching preserves workspace version per context', () => {
  const base = createFreshSession({
    id: 'workspace-version-switch-1',
    createdAt: 100,
    projectRef: '/repo-alpha',
  })
  const template = base.workspaceContexts[0]
  const session: ChatSession = {
    ...base,
    activeWorkspaceContextId: 'ctx-alpha',
    workspaceVersion: 3,
    projectRef: '/repo-alpha',
    workspaceContexts: [
      {
        ...template,
        id: 'ctx-alpha',
        title: 'alpha',
        rootPath: '/repo-alpha',
        workspaceVersion: 3,
      } as ChatSession['workspaceContexts'][number],
      {
        ...template,
        id: 'ctx-beta',
        title: 'beta',
        rootPath: '/repo-beta',
        workspaceVersion: 7,
      } as ChatSession['workspaceContexts'][number],
    ],
  }

  const switched = selectSessionWorkspaceContext(session, 'ctx-beta')
  const alphaContext = switched.workspaceContexts.find((context) => context.id === 'ctx-alpha')

  assert.equal(switched.workspaceVersion, 7)
  assert.equal(alphaContext?.workspaceVersion, 3)
})

test('workspace context switching stays available while the visible session run is live', () => {
  const idle = createFreshSession({ id: 'workspace-switch-idle', createdAt: 100 })
  const running: ChatSession = {
    ...idle,
    isStreaming: true,
    runtime: {
      ...idle.runtime,
      status: 'running',
    },
  }
  const awaitingInput: ChatSession = {
    ...idle,
    runtime: {
      ...idle.runtime,
      status: 'awaiting-input',
    },
  }

  assert.equal(canSelectSessionWorkspaceContext(idle), true)
  assert.equal(canSelectSessionWorkspaceContext(running), true)
  assert.equal(canSelectSessionWorkspaceContext(awaitingInput), true)
})

test('workspace context projection updates can target an inactive context', () => {
  const base = createFreshSession({
    id: 'workspace-inactive-update-1',
    createdAt: 100,
    projectRef: '/repo-alpha',
  })
  const template = base.workspaceContexts[0]
  const alphaMessage: ChatSession['messages'][number] = {
    id: 'alpha-existing-1',
    role: 'user',
    blocks: [makeTextBlock('alpha existing')],
    timestamp: 110,
  }
  const betaMessage: ChatSession['messages'][number] = {
    id: 'beta-visible-1',
    role: 'user',
    blocks: [makeTextBlock('beta visible')],
    timestamp: 120,
  }
  const alphaAssistant: ChatSession['messages'][number] = {
    id: 'alpha-assistant-1',
    role: 'assistant',
    blocks: [makeTextBlock('alpha running')],
    timestamp: 130,
  }
  const session: ChatSession = {
    ...base,
    activeWorkspaceContextId: 'ctx-beta',
    projectRef: '/repo-beta',
    messages: [betaMessage],
    workspaceContexts: [
      {
        ...template,
        id: 'ctx-alpha',
        title: 'alpha',
        rootPath: '/repo-alpha',
        messages: [alphaMessage],
      },
      {
        ...template,
        id: 'ctx-beta',
        title: 'beta',
        rootPath: '/repo-beta',
        messages: [betaMessage],
      },
    ],
  }

  const updated = updateSessionWorkspaceContextProjection(session, 'ctx-alpha', (alpha) => ({
    ...alpha,
    isStreaming: true,
    messages: [...alpha.messages, alphaAssistant],
    runtime: {
      ...alpha.runtime,
      status: 'running',
    },
    updatedAt: 130,
  }))

  assert.equal(updated.activeWorkspaceContextId, 'ctx-beta')
  assert.equal(updated.projectRef, '/repo-beta')
  assert.equal(updated.messages[0]?.id, 'beta-visible-1')

  const alphaContext = updated.workspaceContexts.find((context) => context.id === 'ctx-alpha')
  assert.equal(alphaContext?.isStreaming, true)
  assert.equal(alphaContext?.runtime.status, 'running')
  assert.deepEqual(alphaContext?.messages.map((message) => message.id), [
    'alpha-existing-1',
    'alpha-assistant-1',
  ])

  const switched = selectSessionWorkspaceContext(updated, 'ctx-alpha')
  assert.equal(switched.projectRef, '/repo-alpha')
  assert.equal(switched.isStreaming, true)
  assert.equal(switched.runtime.status, 'running')
  assert.deepEqual(switched.messages.map((message) => message.id), [
    'alpha-existing-1',
    'alpha-assistant-1',
  ])
})

test('workspace context projection stores compaction results without touching visible context', () => {
  const base = createFreshSession({
    id: 'workspace-context-compaction-1',
    createdAt: 100,
    projectRef: '/repo-alpha',
  })
  const template = base.workspaceContexts[0]
  const alphaMessage: ChatSession['messages'][number] = {
    id: 'alpha-existing-1',
    role: 'user',
    blocks: [makeTextBlock('alpha existing')],
    timestamp: 110,
  }
  const betaMessage: ChatSession['messages'][number] = {
    id: 'beta-visible-1',
    role: 'user',
    blocks: [makeTextBlock('beta visible')],
    timestamp: 120,
  }
  const session: ChatSession = {
    ...base,
    activeWorkspaceContextId: 'ctx-beta',
    projectRef: '/repo-beta',
    messages: [betaMessage],
    workspaceContexts: [
      {
        ...template,
        id: 'ctx-alpha',
        title: 'alpha',
        rootPath: '/repo-alpha',
        messages: [alphaMessage],
      },
      {
        ...template,
        id: 'ctx-beta',
        title: 'beta',
        rootPath: '/repo-beta',
        messages: [betaMessage],
      },
    ],
  }
  const view = createCompactContextView('view-alpha', session.id)

  const updated = updateSessionWorkspaceContextProjection(session, 'ctx-alpha', (alpha) => ({
    ...alpha,
    contextView: view,
    contextViewStore: {
      ...alpha.contextViewStore,
      activeViewId: view.id,
      views: [view],
    },
    runtime: {
      ...alpha.runtime,
      isContextCompacting: false,
      contextCompaction: {
        status: 'completed',
        trigger: 'manual',
        requestedAt: 180,
        startedAt: 190,
        finishedAt: 200,
        error: null,
      },
    },
  }))

  assert.equal(updated.activeWorkspaceContextId, 'ctx-beta')
  assert.equal(updated.contextView, null)
  assert.equal(updated.contextViewStore.activeViewId, null)
  assert.equal(updated.messages[0]?.id, 'beta-visible-1')

  const betaContext = updated.workspaceContexts.find((context) => context.id === 'ctx-beta')
  assert.equal(betaContext?.contextView, null)
  assert.equal(betaContext?.contextViewStore.activeViewId, null)

  const switched = selectSessionWorkspaceContext(updated, 'ctx-alpha')
  assert.equal(switched.contextView?.id, 'view-alpha')
  assert.equal(switched.contextViewStore.activeViewId, 'view-alpha')
  assert.equal(switched.runtime.contextCompaction.status, 'completed')
})

test('project workspace selection creates an isolated context per root', () => {
  const base = createFreshSession({
    id: 'workspace-project-1',
    createdAt: 100,
    projectRef: '/repo-alpha',
  })
  const alphaMessage: ChatSession['messages'][number] = {
    id: 'alpha-project-1',
    role: 'user',
    blocks: [makeTextBlock('alpha project')],
    timestamp: 150,
  }
  const alphaSession: ChatSession = {
    ...base,
    messages: [alphaMessage],
  }

  const betaSession = selectOrCreateSessionProjectWorkspaceContext(alphaSession, '/repo-beta')
  const alphaContext = betaSession.workspaceContexts.find(
    (context) => context.rootPath === '/repo-alpha'
  )
  const betaContext = betaSession.workspaceContexts.find(
    (context) => context.rootPath === '/repo-beta'
  )

  assert.equal(betaSession.projectRef, '/repo-beta')
  assert.equal(betaSession.messages.length, 0)
  assert.equal(alphaContext?.messages[0]?.id, 'alpha-project-1')
  assert.ok(betaContext)

  const backToAlpha = selectOrCreateSessionProjectWorkspaceContext(betaSession, '/repo-alpha')
  assert.equal(backToAlpha.projectRef, '/repo-alpha')
  assert.equal(backToAlpha.messages[0]?.id, 'alpha-project-1')
})

test('project session binding is restored from projectRef and legacy workspace root', () => {
  const explicitProject = restoreSessionFromDisk({
    ...createFreshSession({ id: 'project-bound', createdAt: 100 }),
    projectRef: '/repo-explicit',
    workspaceSourceRoot: '/repo-legacy',
    messages: [],
  } as StoredChatSession)
  const legacyProject = restoreSessionFromDisk({
    ...createFreshSession({ id: 'project-legacy', createdAt: 100 }),
    workspaceSourceRoot: '/repo-legacy',
    messages: [],
  } as StoredChatSession)

  assert.equal(explicitProject.projectRef, '/repo-explicit')
  assert.equal(legacyProject.projectRef, '/repo-legacy')
  assert.equal(
    JSON.parse(serializeSessionForDisk(explicitProject)).projectRef,
    '/repo-explicit'
  )
})

test('session space is restored from legacy pure chat sessions and explicit space wins', () => {
  const legacyStored = {
    ...createFreshSession({ id: 'legacy-system-space', createdAt: 100 }),
    pureChatMode: true,
    messages: [],
  } as Partial<StoredChatSession>
  delete legacyStored.space
  const legacySystem = restoreSessionFromDisk({
    ...legacyStored,
  } as StoredChatSession)
  const explicitProject = restoreSessionFromDisk({
    ...createFreshSession({ id: 'explicit-project-space', createdAt: 100 }),
    space: 'project',
    pureChatMode: true,
    messages: [],
  } as StoredChatSession)

  assert.equal(legacySystem.space, 'system')
  assert.equal(legacySystem.pureChatMode, true)
  assert.equal(explicitProject.space, 'project')
  assert.equal(explicitProject.pureChatMode, false)
})

test('legacy auto memory setting is dropped at the disk boundary', () => {
  const session = {
    ...createFreshSession({
    id: 'auto-memory-1',
    createdAt: 100,
    kind: 'chat',
    }),
    autoMemoryEnabled: false,
  } as ReturnType<typeof createFreshSession> & { autoMemoryEnabled: boolean }

  const restored = restoreSessionFromDisk(
    JSON.parse(serializeSessionForDisk(session)) as StoredChatSession
  )

  assert.equal('autoMemoryEnabled' in JSON.parse(serializeSessionForDisk(session)), false)
  assert.equal('autoMemoryEnabled' in restored, false)
})

test('manual session title normalization rejects blank titles and trims valid titles', () => {
  assert.equal(normalizeManualSessionTitle('   '), null)
  assert.equal(normalizeManualSessionTitle('\n\t'), null)
  assert.equal(normalizeManualSessionTitle('  Fix   context   title  '), 'Fix context title')
})

test('generated context title updates only sessions without a manual title', () => {
  const automaticSession = {
    ...createSession('auto-title-1', 100, 'balanced'),
    title: 'first user prompt',
    titleManuallyEdited: false,
  } satisfies ChatSession
  const manualSession = {
    ...createSession('manual-title-1', 100, 'balanced'),
    title: '用户手动标题',
    titleManuallyEdited: true,
  } satisfies ChatSession

  const titled = applyGeneratedContextTitle(automaticSession, '  上下文标题自动生成  ')
  const blankIgnored = applyGeneratedContextTitle(automaticSession, '   ')
  const manualIgnored = applyGeneratedContextTitle(manualSession, '自动标题')

  assert.equal(titled.title, '上下文标题自动生成')
  assert.equal(titled.titleManuallyEdited, false)
  assert.equal(blankIgnored.title, 'first user prompt')
  assert.equal(manualIgnored.title, '用户手动标题')
})

test('manual title edited flag survives disk serialization', () => {
  const session = {
    ...createSession('manual-title-persisted-1', 100, 'balanced'),
    title: '用户手动标题',
    titleManuallyEdited: true,
  } satisfies ChatSession
  const restored = restoreSessionFromDisk(
    JSON.parse(serializeSessionForDisk(session)) as StoredChatSession
  )

  assert.equal(restored.title, '用户手动标题')
  assert.equal(restored.titleManuallyEdited, true)
})

test('legacy disk restore infers manual titles when stored title differs from derived title', () => {
  const session = {
    ...createSession('legacy-manual-title-1', 100, 'balanced'),
    title: '用户旧标题',
    messages: [
      {
        id: 'msg-legacy-title-1',
        role: 'user',
        blocks: [makeTextBlock('first prompt title')],
        timestamp: 100,
      },
    ],
  } satisfies ChatSession
  const { titleManuallyEdited: _titleManuallyEdited, ...stored } = session

  const restored = restoreSessionFromDisk(stored as StoredChatSession)

  assert.equal(restored.title, '用户旧标题')
  assert.equal(restored.titleManuallyEdited, true)
})

test('disk persistence skips fresh placeholder sessions', () => {
  const placeholder = createFreshSession({
    id: 'placeholder-1',
    createdAt: 100,
    kind: 'chat',
  })
  const activeSession = {
    ...createFreshSession({
      id: 'active-1',
      createdAt: 200,
      kind: 'chat',
    }),
    messages: [
      {
        id: 'msg-1',
        role: 'user',
        blocks: [makeTextBlock('hello')],
        timestamp: 200,
      },
    ],
  } satisfies ChatSession
  const pagedSession = {
    ...createFreshSession({
      id: 'paged-1',
      createdAt: 300,
      kind: 'chat',
    }),
    messagePaging: { loadedFromIndex: 60, totalCount: 120 },
  } satisfies ChatSession

  assert.equal(sessionHasPersistableConversation(placeholder), false)
  assert.equal(sessionHasPersistableConversation(pagedSession), true)
  assert.deepEqual(getPersistableChatSessionsForDisk([placeholder]), [])
  assert.deepEqual(
    getPersistableChatSessionsForDisk([placeholder, activeSession]).map((session) => session.id),
    ['active-1']
  )
  assert.deepEqual(
    chooseRestoredChatSessionsForStartup([placeholder, activeSession]).map((session) => session.id),
    ['active-1']
  )
  assert.deepEqual(
    chooseRestoredChatSessionsForStartup([placeholder]).map((session) => session.id),
    []
  )
})

test('startup restore ignores empty dev sessions without persisted conversation', () => {
  const devPlaceholder = createFreshSession({
    id: 'dev-placeholder-1',
    createdAt: 100,
    kind: 'dev',
  })

  assert.equal(sessionHasPersistableConversation(devPlaceholder), false)
  assert.deepEqual(chooseRestoredChatSessionsForStartup([devPlaceholder]), [])
})

test('persisted legacy sessions without a kind restore as normal chat sessions', () => {
  const legacySession = createSession('legacy-1', 100, 'balanced')
  const {
    kind: _kind,
    turnContexts: _turnContexts,
    executionGraph: _executionGraph,
    ...stored
  } = legacySession
  const restored = restoreSessionFromDisk(stored as StoredChatSession)

  assert.equal(restored.id, 'legacy-1')
  assert.equal(restored.kind, 'chat')
})

test('memory graph sessions survive disk restore without becoming normal chat sessions', () => {
  const memorySession = createSession('memory-restore-1', 100, 'balanced', '', 'memory')
  const restored = restoreSessionFromDisk(
    JSON.parse(serializeSessionForDisk(memorySession)) as StoredChatSession
  )

  assert.equal(restored.id, 'memory-restore-1')
  assert.equal(restored.kind, 'memory')
})

test('disk-restored running sessions clear stale streaming runtime state', () => {
  const runningSession = createSession('stuck-1', 100, 'balanced')
  const stuckPayload: StoredChatSession = {
    ...runningSession,
    isStreaming: true,
    runtime: {
      ...runningSession.runtime,
      status: 'running',
      activeTurn: 2,
    },
  }

  const restored = restoreSessionFromDisk(stuckPayload)
  assert.equal(restored.id, 'stuck-1')
  assert.equal(restored.isStreaming, false)
  assert.equal(restored.runtime.status, 'idle')
  assert.equal(restored.runtime.activeTurn, null)
})

test('disk restore preserves crew agent runs and marks active orphan lanes interrupted', () => {
  const session = createSession('crew-restore-1', 100, 'balanced')
  const storedPayload = {
    ...session,
    crewAgentRuns: [
      {
        runId: 'run-a',
        parentCrewSessionId: 'crew-restore-1',
        instanceId: 'project-a',
        laneSourceSessionId: 'crew-restore-1:workspace-lane:project-a',
        runKind: 'principal',
        spaceKind: 'project',
        workspaceRoot: '/repo/a',
        title: 'Project A',
        runStatus: 'blocked',
        lastEnvelopeStatus: 'accepted',
        createdAt: 100,
        updatedAt: 150,
        transcriptRef: 'chat-session:crew-restore-1:workspace-lane:project-a',
        debugRef: 'chat-debug:crew-restore-1:workspace-lane:project-a',
        artifactRefs: [],
      },
      {
        runId: 'run-b',
        parentCrewSessionId: 'crew-restore-1',
        instanceId: 'project-b',
        laneSourceSessionId: 'crew-restore-1:workspace-lane:project-b',
        runKind: 'background',
        spaceKind: 'project',
        workspaceRoot: '/repo/b',
        title: 'Project B delegate',
        runStatus: 'running',
        lastEnvelopeStatus: 'running',
        createdAt: 110,
        updatedAt: 160,
        transcriptRef: 'chat-session:crew-restore-1:workspace-lane:project-b',
        debugRef: 'chat-debug:crew-restore-1:workspace-lane:project-b',
        artifactRefs: [],
      },
      {
        runId: 'run-c',
        parentCrewSessionId: 'crew-restore-1',
        instanceId: 'project-c',
        laneSourceSessionId: 'crew-restore-1:workspace-lane:project-c',
        runKind: 'background',
        spaceKind: 'project',
        workspaceRoot: '/repo/c',
        title: 'Project C finished',
        runStatus: 'completed',
        lastEnvelopeStatus: 'completed',
        createdAt: 120,
        updatedAt: 170,
        transcriptRef: 'chat-session:crew-restore-1:workspace-lane:project-c',
        debugRef: 'chat-debug:crew-restore-1:workspace-lane:project-c',
        artifactRefs: [],
      },
    ],
  } as StoredChatSession & { crewAgentRuns: unknown[] }

  const restored = restoreSessionFromDisk(storedPayload) as ChatSession & {
    crewAgentRuns?: Array<{ runId: string; runStatus: string; lastEnvelopeStatus: Nullable<string> }>
  }
  const serialized = JSON.parse(serializeSessionForDisk(restored)) as {
    crewAgentRuns?: Array<{ runId: string; runStatus: string }>
  }
  const snapshot = serializeSessionForDiskSnapshot(restored).session as {
    crewAgentRuns?: Array<{ runId: string; runStatus: string }>
  }

  assert.deepEqual(
    restored.crewAgentRuns?.map((run) => ({
      runId: run.runId,
      runStatus: run.runStatus,
      lastEnvelopeStatus: run.lastEnvelopeStatus,
    })),
    [
      { runId: 'run-a', runStatus: 'interrupted', lastEnvelopeStatus: 'cancelled' },
      { runId: 'run-b', runStatus: 'interrupted', lastEnvelopeStatus: 'cancelled' },
      { runId: 'run-c', runStatus: 'completed', lastEnvelopeStatus: 'completed' },
    ]
  )
  assert.deepEqual(
    serialized.crewAgentRuns?.map((run) => ({ runId: run.runId, runStatus: run.runStatus })),
    [
      { runId: 'run-a', runStatus: 'interrupted' },
      { runId: 'run-b', runStatus: 'interrupted' },
      { runId: 'run-c', runStatus: 'completed' },
    ]
  )
  assert.deepEqual(
    snapshot.crewAgentRuns?.map((run) => ({ runId: run.runId, runStatus: run.runStatus })),
    [
      { runId: 'run-a', runStatus: 'interrupted' },
      { runId: 'run-b', runStatus: 'interrupted' },
      { runId: 'run-c', runStatus: 'completed' },
    ]
  )
})

test('disk-restored awaiting-confirmation sessions preserve pending confirmation UI', () => {
  const session = createSession('confirm-1', 100, 'balanced')
  const storedPayload: StoredChatSession = {
    ...session,
    isStreaming: false,
    runtime: {
      ...session.runtime,
      status: 'awaiting-confirmation',
      teamPhase: 'waiting-confirmation',
      awaitingConfirmationExecutionId: 'execution-1',
      awaitingConfirmationMessage: 'Approve?',
    },
  }

  const restored = restoreSessionFromDisk(storedPayload)

  assert.equal(restored.runtime.status, 'awaiting-confirmation')
  assert.equal(restored.runtime.teamPhase, 'waiting-confirmation')
  assert.equal(restored.runtime.awaitingConfirmationExecutionId, 'execution-1')
  assert.equal(restored.runtime.awaitingConfirmationMessage, 'Approve?')
})

test('disk-restored awaiting-input sessions preserve pending input UI', () => {
  const session = createSession('input-1', 100, 'balanced')
  const storedPayload: StoredChatSession = {
    ...session,
    isStreaming: false,
    runtime: {
      ...session.runtime,
      status: 'awaiting-input',
      teamPhase: 'waiting-confirmation',
      awaitingInputExecutionId: 'execution-2',
      awaitingInputQuestion: 'Which file should I edit?',
    },
  }

  const restored = restoreSessionFromDisk(storedPayload)

  assert.equal(restored.runtime.status, 'awaiting-input')
  assert.equal(restored.runtime.teamPhase, 'waiting-confirmation')
  assert.equal(restored.runtime.awaitingInputExecutionId, 'execution-2')
  assert.equal(restored.runtime.awaitingInputQuestion, 'Which file should I edit?')
})

test('disk restore preserves complete runtime context usage estimates', () => {
  const session = createSession('estimate-complete-1', 100, 'balanced')
  const restored = restoreSessionFromDisk({
    ...session,
    runtime: {
      ...session.runtime,
      lastContextUsageEstimate: {
        turn: 2,
        model: 'ultra',
        estimatedTokens: 147_644,
        estimatedChars: 590_576,
        contextWindow: 200_000,
        usableContextWindow: 180_000,
        reservedOutputTokens: 20_000,
        tokenPercent: 82.02,
        payloadPercent: 0,
        percent: 82.02,
        source: 'provider-request-compiler',
        pressureKind: 'tokens',
        ledger: [
          {
            id: 'message:1',
            zone: 'recent-turns',
            chars: 400_000,
            estimatedTokens: 100_000,
            action: 'inline',
            reason: 'recent user message',
          },
        ],
        attentionTrace: [
          {
            stage: 'context-attention',
            action: 'handle',
            target: 'message:2',
            reason: 'old payload selected for handle',
            score: 0.42,
            metadata: {
              actionCandidates: [{ action: 'handle', expectedValue: 0.4 }],
              routeValidation: { passed: true },
            },
          },
        ],
        timestamp: 123,
      },
    },
  })

  assert.equal(restored.runtime.lastContextUsageEstimate?.source, 'provider-request-compiler')
  assert.equal(restored.runtime.lastContextUsageEstimate?.usableContextWindow, 180_000)
  assert.equal(restored.runtime.lastContextUsageEstimate?.ledger[0]?.zone, 'recent-turns')
  assert.equal(restored.runtime.lastContextUsageEstimate?.attentionTrace?.[0]?.target, 'message:2')
  assert.deepEqual(
    restored.runtime.lastContextUsageEstimate?.attentionTrace?.[0]?.metadata?.routeValidation,
    { passed: true }
  )
})

test('disk restore drops incomplete runtime context usage estimates', () => {
  const session = createSession('estimate-incomplete-1', 100, 'balanced')
  const restored = restoreSessionFromDisk({
    ...session,
    runtime: {
      ...session.runtime,
      lastContextUsageEstimate: {
        model: 'ultra',
        estimatedTokens: 147_644,
        estimatedChars: 590_576,
        contextWindow: 200_000,
        tokenPercent: 82.02,
        payloadPercent: 0,
        percent: 82.02,
        timestamp: 123,
      },
    } as StoredChatSession['runtime'],
  })

  assert.equal(restored.runtime.lastContextUsageEstimate, null)
})

test('goal mode is persisted while legacy run profile is dropped', () => {
  const session = createSession(
    'run-control-1',
    100,
    'balanced',
    '',
    'chat',
    null,
    'expert',
    'expanded',
    true,
    true
  )
  const stored = JSON.parse(serializeSessionForDisk(session)) as Record<string, unknown>

  assert.equal('thinkingDepth' in stored, false)
  assert.equal('toolSurfaceProfile' in stored, false)
  assert.equal('permissionApprovalMode' in stored, false)
  assert.equal('webSearchEnabled' in stored, false)
  assert.equal('runProfile' in stored, false)
  assert.equal(stored.goalMode, true)

  const restored = restoreSessionFromDisk(
    {
      ...stored,
      thinkingDepth: 'deep',
      toolSurfaceProfile: 'expert',
    } as StoredChatSession
  )
  const restoredRecord = restored as unknown as Record<string, unknown>

  assert.equal('thinkingDepth' in restoredRecord, false)
  assert.equal('toolSurfaceProfile' in restoredRecord, false)
  assert.equal('permissionApprovalMode' in restoredRecord, false)
  assert.equal('webSearchEnabled' in restoredRecord, false)
  assert.equal('runProfile' in restoredRecord, false)
  assert.equal(restored.goalMode, true)
})

test('legacy run profile is ignored while goal mode survives disk serialization', () => {
  const session = createSession(
    'budget-1',
    100,
    'balanced',
    '',
    'chat',
    null,
    'guided',
    'tiny',
    true,
    true
  )
  const restored = restoreSessionFromDisk(
    JSON.parse(serializeSessionForDisk(session)) as StoredChatSession
  )
  assert.equal('runProfile' in restored, false)
  assert.equal(restored.goalMode, true)

  const legacy = JSON.parse(serializeSessionForDisk(session)) as Partial<StoredChatSession> & {
    runProfile?: string
  }
  legacy.runProfile = 'tiny'
  delete legacy.goalMode
  legacy.workspaceContexts = legacy.workspaceContexts?.map((context) => {
    const { goalMode: _goalMode, ...rest } = context
    return rest as typeof context
  })
  const restoredLegacy = restoreSessionFromDisk(legacy as StoredChatSession)
  assert.equal('runProfile' in restoredLegacy, false)
  assert.equal(restoredLegacy.goalMode, false)
})

test('worker thread logs survive session disk serialization', () => {
  const session = createSession('threaded-1', 100, 'balanced')
  const serialized = serializeSessionForDisk({
    ...session,
    workerThreads: [
      {
        threadId: 'thread-1',
        taskId: 'task-1',
        nodeId: 'discover',
        title: '理解代码上下文',
        agentName: 'Scout',
        roleId: 'operator',
        phase: 'researching',
        status: 'completed',
        workspaceTarget: { kind: 'project', rootPath: '/tmp/project' },
        dag: null,
        subagentType: null,
        mode: null,
        model: null,
        startedAt: 10,
        updatedAt: 20,
        input: 'Scan the project and keep the full prompt.',
        output: 'done',
        summary: 'summary',
        error: null,
        messages: [],
      },
    ],
  })

  const restored = restoreSessionFromDisk(JSON.parse(serialized) as StoredChatSession)

  assert.equal(restored.workerThreads.length, 1)
  assert.equal(restored.workerThreads[0]?.threadId, 'thread-1')
  assert.equal(restored.workerThreads[0]?.agentName, 'Scout')
  assert.equal(restored.workerThreads[0]?.input, 'Scan the project and keep the full prompt.')
  assert.equal(restored.workerThreads[0]?.output, 'done')
})

test('all worker thread chat transcripts survive session disk serialization', () => {
  const session = createSession('threaded-transcripts-1', 100, 'balanced')
  const serialized = serializeSessionForDisk({
    ...session,
    workerThreads: [
      {
        threadId: 'thread-1',
        taskId: 'task-1',
        nodeId: 'discover',
        title: '探索上下文',
        agentName: 'Scout',
        roleId: 'operator',
        phase: 'researching',
        status: 'completed',
        workspaceTarget: null,
        dag: null,
        subagentType: null,
        mode: null,
        model: null,
        startedAt: 10,
        updatedAt: 20,
        input: null,
        output: 'first summary',
        summary: 'first',
        error: null,
        messages: [
          {
            id: 'thread-1:assistant:1',
            role: 'assistant',
            blocks: [{ type: 'text', text: 'first summary' }],
            timestamp: 20,
          },
        ],
      },
      {
        threadId: 'thread-2',
        taskId: 'task-1',
        nodeId: 'verify',
        title: '验证修改',
        agentName: 'Forge',
        roleId: 'coder',
        phase: 'verifying',
        status: 'completed',
        workspaceTarget: null,
        dag: null,
        subagentType: null,
        mode: null,
        model: null,
        startedAt: 30,
        updatedAt: 40,
        input: null,
        output: 'second summary',
        summary: 'second',
        error: null,
        messages: [
          {
            id: 'thread-2:assistant:1',
            role: 'assistant',
            blocks: [
              { type: 'text', text: 'second summary' },
              {
                type: 'tool-call',
                toolCallId: 'worker-tool-1',
                toolName: 'run_command',
                args: { cmd: 'bun test' },
                result: { status: 'passed' },
                isRunning: false,
                startedAt: 35,
                finishedAt: 38,
              },
            ],
            timestamp: 40,
          },
        ],
      },
    ],
  })

  const restored = restoreSessionFromDisk(JSON.parse(serialized) as StoredChatSession)

  assert.equal(restored.workerThreads.length, 2)
  assert.equal(restored.workerThreads[0]?.threadId, 'thread-1')
  assert.equal(restored.workerThreads[1]?.threadId, 'thread-2')
  assert.equal(restored.workerThreads[1]?.status, 'completed')
  assert.equal(restored.workerThreads[0]?.messages.length, 1)
  assert.equal(restored.workerThreads[1]?.messages[0]?.blocks.length, 2)
})

test('workspace context worker thread details are serialized with context ownership', () => {
  const session = createSession('threaded-contexts-1', 100, 'balanced')
  const alpha = createWorkspaceContext({
    id: 'ctx-alpha',
    title: 'alpha',
    rootPath: '/repo-alpha',
    createdAt: 1,
    updatedAt: 100,
  })
  const beta = createWorkspaceContext({
    id: 'ctx-beta',
    title: 'beta',
    rootPath: '/repo-beta',
    createdAt: 2,
    updatedAt: 100,
  })
  const alphaWorker = {
    threadId: 'thread-shared',
    taskId: 'task-alpha',
    nodeId: 'alpha',
    title: 'Alpha worker',
    agentName: 'Scout',
    roleId: null,
    phase: null,
    status: null,
    workspaceTarget: { kind: 'project' as const, rootPath: '/repo-alpha' },
    dag: null,
    subagentType: null,
    mode: null,
    model: null,
    startedAt: 10,
    updatedAt: 20,
    input: null,
    output: 'alpha output',
    summary: 'alpha',
    error: null,
    messages: [
      {
        id: 'alpha-thread-message',
        role: 'assistant' as const,
        blocks: [{ type: 'text' as const, text: 'alpha detail' }],
        timestamp: 20,
      },
    ],
  }
  const snapshot = serializeSessionForDiskSnapshot({
    ...session,
    workerThreads: [alphaWorker],
    activeWorkspaceContextId: alpha.id,
    workspaceContexts: [
      {
        ...alpha,
        workerThreads: [alphaWorker],
      },
      {
        ...beta,
        workerThreads: [
          {
            threadId: 'thread-shared',
            taskId: 'task-beta',
            nodeId: 'beta',
            title: 'Beta worker',
            agentName: 'Scout',
            roleId: null,
            phase: null,
            status: null,
            workspaceTarget: { kind: 'project', rootPath: '/repo-beta' },
            dag: null,
            subagentType: null,
            mode: null,
            model: null,
            startedAt: 30,
            updatedAt: 40,
            input: null,
            output: 'beta output',
            summary: 'beta',
            error: null,
            messages: [
              {
                id: 'beta-thread-message',
                role: 'assistant',
                blocks: [{ type: 'text', text: 'beta detail' }],
                timestamp: 40,
              },
            ],
          },
        ],
      },
    ],
  }) as { workerThreads: Array<{ threadId: string; workspaceContextId?: string; output: string }> }

  assert.deepEqual(
    snapshot.workerThreads.map((thread) => [
      thread.workspaceContextId,
      thread.threadId,
      thread.output,
    ]),
    [
      ['ctx-alpha', 'thread-shared', 'alpha output'],
      ['ctx-beta', 'thread-shared', 'beta output'],
    ]
  )
})

test('session disk snapshot separates metadata from message timelines', () => {
  const session = createSession('snapshot-1', 100, 'balanced')
  const message = (id: string): ChatSession['messages'][number] => ({
    id,
    role: 'user',
    blocks: [{ type: 'text', text: id }],
    timestamp: 100,
  })

  const snapshot = serializeSessionForDiskSnapshot({
    ...session,
    activeBranchId: 'branch-main',
    messages: [message('active-1'), message('active-2')],
    messagePaging: { loadedFromIndex: 70, totalCount: 72 },
    workerThreads: [
      {
        threadId: 'thread-snapshot-1',
        taskId: 'task-1',
        nodeId: 'discover',
        title: '探索上下文',
        agentName: 'Scout',
        roleId: 'operator',
        phase: 'researching',
        status: 'completed',
        workspaceTarget: null,
        dag: null,
        subagentType: null,
        mode: null,
        model: null,
        startedAt: 90,
        updatedAt: 120,
        input: null,
        output: 'thread output',
        summary: 'thread summary',
        error: null,
        messages: [message('thread-message-1')],
      },
    ],
    headSnapshot: {
      messages: [message('head-1')],
      messagePaging: null,
      messageRunMarkers: [],
      trace: [],
      turnContexts: [],
      workspaceSnapshot: { roots: [] },
      workspaceCheckpointId: null,
    },
    branches: [
      {
        id: 'branch-main',
        name: 'main',
        parentBranchId: null,
        forkedFromCheckpointId: null,
        createdAt: 100,
        updatedAt: 100,
        worktreePath: null,
        state: null,
      },
      {
        id: 'branch-archived',
        name: 'archived',
        parentBranchId: 'branch-main',
        forkedFromCheckpointId: null,
        createdAt: 100,
        updatedAt: 100,
        worktreePath: null,
        state: {
          messages: [message('archived-1')],
          messagePaging: null,
          messageRunMarkers: [],
          trace: [],
          turnContexts: [],
          checkpoints: { checkpoints: [], activeCheckpointId: null },
          headSnapshot: null,
          workspaceSnapshot: { roots: [] },
          workspaceCheckpointId: null,
        },
      },
    ],
  })

  const metadata = snapshot.session as any
  assert.deepEqual(metadata.messages, [])
  assert.equal(metadata.messagePaging, null)
  assert.equal('workerThreads' in metadata, false)
  assert.equal(snapshot.workerThreads?.length, 1)
  assert.equal((snapshot.workerThreads?.[0] as any).threadId, 'thread-snapshot-1')
  assert.equal((snapshot.workerThreads?.[0] as any).messages[0].id, 'thread-message-1')
  assert.deepEqual(metadata.headSnapshot.messages, [])
  assert.deepEqual(metadata.branches[1].state.messages, [])
  assert.deepEqual(metadata.workspaceContexts[0].messages, [])
  assert.deepEqual(metadata.workspaceContexts[0].headSnapshot.messages, [])
  assert.deepEqual(metadata.workspaceContexts[0].branches[1].state.messages, [])

  const timelineSummary = snapshot.timelines.map((timeline) => [
    timeline.key,
    timeline.messages.map((item) => item.id),
  ])
  const workspaceContextId = metadata.activeWorkspaceContextId
  assert.deepEqual(timelineSummary.slice(0, 3), [
    ['branch:branch-main', ['active-1', 'active-2']],
    ['branch:branch-main:head', ['head-1']],
    ['branch:branch-archived', ['archived-1']],
  ])
  assert.deepEqual(timelineSummary.slice(3), [
    [`workspace:${workspaceContextId}:branch:branch-main`, ['active-1', 'active-2']],
    [`workspace:${workspaceContextId}:branch:branch-main:head`, ['head-1']],
    [`workspace:${workspaceContextId}:branch:branch-archived`, ['archived-1']],
  ])
  assert.deepEqual(snapshot.timelines[0]?.messagePaging, { loadedFromIndex: 70, totalCount: 72 })
})

test('disk restore preserves an already paged latest message window', () => {
  const session = createSession('paged-restore-1', 100, 'balanced')
  const messages: ChatSession['messages'] = Array.from({ length: 60 }, (_, index) => {
    const messageIndex = 70 + index
    return {
      id: `msg-${messageIndex}`,
      role: index % 2 === 0 ? 'user' : 'assistant',
      blocks: [makeTextBlock(`message ${messageIndex}`)],
      timestamp: 1_000 + messageIndex,
    }
  })

  const restored = restoreSessionFromDisk({
    ...session,
    messages,
    messagePaging: { loadedFromIndex: 70, totalCount: 130 },
  } as StoredChatSession)

  assert.equal(restored.messages.length, 60)
  assert.equal(restored.messages[0]?.id, 'msg-70')
  assert.equal(restored.messages.at(-1)?.id, 'msg-129')
  assert.deepEqual(restored.messagePaging, { loadedFromIndex: 70, totalCount: 130 })
})
