/**
 * @test-meta
 * title: 聊天会话类型
 * summary: 渲染层 · 钩子钩子：聊天会话类型的状态流转、副作用与生命周期。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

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
  makeTextBlock,
} from '../../../renderer/src/hooks/chat/state/session/chatSessionFactories'
import {
  chooseRestoredChatSessionsForStartup,
  getMostRecentSessionByKind,
  getPersistableChatSessionsForDisk,
  restoreSessionFromDisk,
  serializeSessionForDisk,
  serializeSessionForDiskSnapshot,
  sessionHasPersistableConversation,
} from '../../../renderer/src/hooks/chat/state/session/chatSessionPersistence'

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

  assert.deepEqual(
    snapshot.timelines.map((timeline) => [timeline.key, timeline.messages.map((item) => item.id)]),
    [
      ['branch:branch-main', ['active-1', 'active-2']],
      ['branch:branch-main:head', ['head-1']],
      ['branch:branch-archived', ['archived-1']],
    ]
  )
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
