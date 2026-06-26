/**
 * @test-meta
 * title: 聊天运行时
 * summary: 渲染层 · 钩子钩子：聊天运行时的状态流转、副作用与生命周期。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { test } from 'bun:test'

import type { ChatSession } from '../../../renderer/src/hooks/chat'
import {
  ACTIVE_CHAT_RUN_STATUSES,
  clearInactiveStreamingFlag,
  hasStaleStreamClaim,
  hasStaleUserAbortForFreshSend,
  isAwaitingInteractionRunStatus,
  shouldStartPreparedChatExecution,
} from '../../../renderer/src/hooks/chat/runtime/models/chatRuntimeLifecycle'

const StopRewindSourcePath = resolve(
  'src/renderer/src/hooks/chat/runtime/hooks/useChatExecutionActions/useChatExecutionStopRewind.ts'
)
const BranchesSourcePath = resolve(
  'src/renderer/src/hooks/chat/runtime/hooks/useChatExecutionActions/useChatExecutionBranches.ts'
)
const CheckpointTravelSourcePath = resolve(
  'src/renderer/src/hooks/chat/runtime/hooks/useChatExecutionActions/useChatExecutionCheckpointTravel.ts'
)
const SendMessageSourcePath = resolve(
  'src/renderer/src/hooks/chat/runtime/hooks/useChatExecutionActions/useChatExecutionSendMessage.ts'
)
const UseChatIndexSourcePath = resolve(
  'src/renderer/src/hooks/chat/runtime/hooks/useChat/index.tsx'
)
const WorkspaceCheckpointDiffCaptureSourcePath = resolve(
  'src/renderer/src/hooks/chat/runtime/hooks/useChatStreaming/useChatWorkspaceCheckpointDiffCapture.ts'
)
const StreamingEventApplicatorsSourcePath = resolve(
  'src/renderer/src/hooks/chat/runtime/hooks/useChatStreaming/useChatStreamingEventApplicators.ts'
)
const StreamingListenSourcePath = resolve(
  'src/renderer/src/hooks/chat/runtime/hooks/useChatStreaming/useChatStreamingListen.ts'
)

function createSession(
  status: ChatSession['runtime']['status'],
  isStreaming: boolean
): ChatSession {
  return {
    id: 'session-1',
    kind: 'chat',
    title: 'Test',
    titleManuallyEdited: false,
    createdAt: 1,
    updatedAt: 1,
    goalMode: false,
    space: 'project',
    pureChatMode: false,
    selectedProvider: null,
    selectedModel: '',
    projectRef: null,
    workspaceVersion: 0,
    activeWorkspaceContextId: 'ctx-main',
    workspaceContexts: [],
    messages: [],
    messageRunMarkers: [],
    isStreaming,
    contextView: null,
    contextViewStore: {
      activeViewId: null,
      views: [],
      maxViews: 8,
    },
    runtime: {
      status,
      teamPhase: null,
      activeTurn: null,
      completedTurns: 0,
      isContextCompacting: false,
      contextCompaction: {
        status: 'idle',
        requestedAt: null,
        startedAt: null,
        finishedAt: null,
        error: null,
      },
      lastContextCompactionAt: null,
      lastContextUsageEstimate: null,
      usageTelemetry: [],
      evidenceLedger: [],
      lastError: null,
      connectionRetryAttempt: null,
      connectionRetryMaxAttempts: null,
      connectionRetryMessage: null,
      lastRunStartedAt: null,
      lastRunFinishedAt: null,
      awaitingConfirmationExecutionId: null,
      awaitingConfirmationMessage: null,
      awaitingConfirmationUserActionCards: [],
      awaitingInputExecutionId: null,
      awaitingInputQuestion: null,
      stickyDockItems: [],
    },
    trace: [],
    turnContexts: [],
    debugNetworkTrace: [],
    debugIpcTrace: [],
    executionGraph: null,
    workerThreads: [],
    crewAgentRuns: [],
    checkpoints: { checkpoints: [], activeCheckpointId: null },
    headSnapshot: null,
    branches: [
      {
        id: 'branch-main',
        name: 'main',
        parentBranchId: null,
        forkedFromCheckpointId: null,
        createdAt: 1,
        updatedAt: 1,
        worktreePath: null,
        state: null,
      },
    ],
    activeBranchId: 'branch-main',
    workspaceSourceRoot: null,
    messagePaging: null,
  }
}

test('chat runtime lifecycle treats only live statuses as active', () => {
  assert.equal(ACTIVE_CHAT_RUN_STATUSES.has('running'), true)
  assert.equal(ACTIVE_CHAT_RUN_STATUSES.has('awaiting-confirmation'), true)
  assert.equal(ACTIVE_CHAT_RUN_STATUSES.has('awaiting-input'), true)
  assert.equal(ACTIVE_CHAT_RUN_STATUSES.has('failed'), false)
  assert.equal(ACTIVE_CHAT_RUN_STATUSES.has('aborted'), false)
})

test('chat runtime lifecycle identifies awaiting interaction statuses', () => {
  assert.equal(isAwaitingInteractionRunStatus('awaiting-confirmation'), true)
  assert.equal(isAwaitingInteractionRunStatus('awaiting-input'), true)
  assert.equal(isAwaitingInteractionRunStatus('running'), false)
  assert.equal(isAwaitingInteractionRunStatus('failed'), false)
})

test('stale stream claim covers terminal or detached streaming flags', () => {
  assert.equal(hasStaleStreamClaim(createSession('failed', true)), true)
  assert.equal(hasStaleStreamClaim(createSession('running', false)), true)
  assert.equal(hasStaleStreamClaim(createSession('awaiting-input', true)), false)
})

test('clearing inactive streaming flag preserves active sessions', () => {
  const failedSession = createSession('failed', true)
  const cleared = clearInactiveStreamingFlag(failedSession)

  assert.equal(cleared.isStreaming, false)
  assert.equal(cleared.runtime.status, 'failed')
  assert.notEqual(cleared, failedSession)

  const runningSession = createSession('running', true)
  assert.equal(clearInactiveStreamingFlag(runningSession), runningSession)
})

test('prepared chat execution does not start after a user abort', () => {
  const runningSession = createSession('running', true)

  assert.equal(shouldStartPreparedChatExecution(runningSession, false), true)
  assert.equal(shouldStartPreparedChatExecution(runningSession, true), false)
  assert.equal(shouldStartPreparedChatExecution(createSession('aborted', false), false), false)
  assert.equal(shouldStartPreparedChatExecution(null, false), false)
})

test('history mutation guards check only the active workspace context stream', () => {
  const stopRewindSource = readFileSync(StopRewindSourcePath, 'utf8')
  const branchesSource = readFileSync(BranchesSourcePath, 'utf8')
  const checkpointTravelSource = readFileSync(CheckpointTravelSourcePath, 'utf8')

  assert.match(
    stopRewindSource,
    /isChatStreamActive\(\s*currentSession\.id,\s*currentSession\.activeWorkspaceContextId\s*\)/u
  )
  assert.match(
    branchesSource,
    /isChatStreamActive\(\s*session\.id,\s*session\.activeWorkspaceContextId\s*\)/u
  )
  assert.match(
    checkpointTravelSource,
    /isChatStreamActive\(\s*session\.id,\s*session\.activeWorkspaceContextId\s*\)/u
  )
  assert.doesNotMatch(stopRewindSource, /isAnyChatStreamActiveForSourceSession/u)
  assert.doesNotMatch(branchesSource, /isAnyChatStreamActiveForSourceSession/u)
  assert.doesNotMatch(checkpointTravelSource, /isAnyChatStreamActiveForSourceSession/u)
  assert.doesNotMatch(stopRewindSource, /streamingRef\.current/u)
  assert.doesNotMatch(branchesSource, /hasActiveRun\(session,\s*streamingRef\.current\)/u)
  assert.doesNotMatch(
    checkpointTravelSource,
    /hasActiveRun\(session,\s*streamingRef\.current\)/u
  )
})

test('workspace checkpoint captures are limited to the active workspace context root', () => {
  const stopRewindSource = readFileSync(StopRewindSourcePath, 'utf8')
  const branchesSource = readFileSync(BranchesSourcePath, 'utf8')
  const checkpointTravelSource = readFileSync(CheckpointTravelSourcePath, 'utf8')
  const sendMessageSource = readFileSync(SendMessageSourcePath, 'utf8')
  const checkpointDiffSource = readFileSync(WorkspaceCheckpointDiffCaptureSourcePath, 'utf8')

  assert.match(sendMessageSource, /rootPath:\s*currentSession\.projectRef/u)
  assert.match(branchesSource, /rootPath:\s*session\.projectRef/u)
  assert.match(checkpointTravelSource, /rootPath:\s*session\.projectRef/u)
  assert.match(stopRewindSource, /rootPath:\s*currentSession\.projectRef/u)
  assert.match(checkpointDiffSource, /rootPath:\s*completedSession\.projectRef/u)
})

test('send workspace preparation receives the active workspace context identity', () => {
  const sendMessageSource = readFileSync(SendMessageSourcePath, 'utf8')

  assert.match(sendMessageSource, /prepareWorkspaceForOutboundMessage\(sessionId,\s*\{/u)
  assert.match(sendMessageSource, /activeWorkspaceContextRootPath:\s*currentSession\.projectRef/u)
  assert.match(sendMessageSource, /activeWorkspaceContextSpace:\s*currentSession\.space/u)
  assert.match(sendMessageSource, /workspaceRootApi:\s*rendererIpc\.workspace/u)
})

test('rewind memory cleanup is scoped to the active workspace context', () => {
  const stopRewindSource = readFileSync(StopRewindSourcePath, 'utf8')

  assert.match(
    stopRewindSource,
    /deleteMemoriesAfterCheckpoint\(\s*currentSession\.id,\s*checkpoint\.cutoffTimestamp,\s*currentSession\.activeWorkspaceContextId\s*\)/u
  )
})

test('rewind state mutation is scoped to the active workspace context', () => {
  const stopRewindSource = readFileSync(StopRewindSourcePath, 'utf8')

  assert.match(stopRewindSource, /rewindSessionWorkspaceContextBeforeMessage/u)
  assert.match(
    stopRewindSource,
    /rewindSessionWorkspaceContextBeforeMessage\(\s*currentSession,\s*currentSession\.activeWorkspaceContextId,\s*messageId/u
  )
  assert.doesNotMatch(stopRewindSource, /rewindSessionBeforeMessage\(/u)
})

test('checkpoint travel and branch mutations are scoped to the active workspace context', () => {
  const branchesSource = readFileSync(BranchesSourcePath, 'utf8')
  const checkpointTravelSource = readFileSync(CheckpointTravelSourcePath, 'utf8')

  assert.match(checkpointTravelSource, /updateSessionWorkspaceContext/u)
  assert.match(
    checkpointTravelSource,
    /updateSessionWorkspaceContext\(\s*current,\s*workspaceContextId,/u
  )
  assert.match(branchesSource, /updateSessionWorkspaceContext/u)
  assert.match(
    branchesSource,
    /updateSessionWorkspaceContext\(\s*current,\s*workspaceContextId,/u
  )
  assert.doesNotMatch(
    checkpointTravelSource,
    /updateSession\(sessionId,\s*\(current\)\s*=>\s*restoreSessionTo/u
  )
  assert.doesNotMatch(
    branchesSource,
    /updateSession\(sessionId,\s*\(current\)\s*=>\s*\{\s*const next = createBranchFromSource\(current/u
  )
})

test('interrupting a workspace context stream updates the source session workspace context', () => {
  const lifecycleSource = readFileSync(
    resolve(
      'src/renderer/src/hooks/chat/runtime/hooks/useChatStreaming/useChatStreamingLifecycle.ts'
    ),
    'utf8'
  )

  assert.doesNotMatch(lifecycleSource, /updateSession\(streamScopeId,/u)
  assert.match(
    lifecycleSource,
    /const sourceSessionId = readChatStreamSourceSessionIdFromScope\(streamScopeId\)/u
  )
  assert.match(
    lifecycleSource,
    /updateSessionWorkspaceContext\(\s*sourceSession,\s*streamWorkspaceContextId,/u
  )
  assert.match(
    lifecycleSource,
    /getSessionStreamWorkspaceContextId\(streamScopeId\)\s*\?\?\s*toNullable\(session\?\.activeWorkspaceContextId\?\.trim\(\) \|\| null\)/u
  )
  assert.match(
    lifecycleSource,
    /const streamSession =[\s\S]*deriveSessionWorkspaceContextView\(session,\s*streamWorkspaceContextId\)/u
  )
  assert.match(
    lifecycleSource,
    /streamSession\.isStreaming \|\|\s*ACTIVE_CHAT_RUN_STATUSES\.has\(streamSession\.runtime\.status\)/u
  )
  assert.match(lifecycleSource, /abortChatStream\(sourceSessionId\)/u)
})

test('interrupting a source-session stream without workspace context marks the source session aborted locally', () => {
  const lifecycleSource = readFileSync(
    resolve(
      'src/renderer/src/hooks/chat/runtime/hooks/useChatStreaming/useChatStreamingLifecycle.ts'
    ),
    'utf8'
  )

  assert.match(
    lifecycleSource,
    /if \(!streamWorkspaceContextId\)\s*\{[\s\S]*updateSession\(sourceSessionId,\s*markAborted\)[\s\S]*abortChatStream\(sourceSessionId\)[\s\S]*return[\s\S]*\}/u
  )
})

test('stream events for workspace contexts update the source session workspace context', () => {
  const eventApplicatorsSource = readFileSync(StreamingEventApplicatorsSourcePath, 'utf8')

  assert.match(
    eventApplicatorsSource,
    /updateSessionWorkspaceContext\(\s*session,\s*targetContextId,\s*updater\)/u
  )
  // contextId 由 scope key 解析；无解析结果时回退 active context，绝不静默丢弃。
  assert.match(
    eventApplicatorsSource,
    /readChatStreamWorkspaceContextIdFromScope\(streamScopeId\)/u
  )
  assert.doesNotMatch(eventApplicatorsSource, /if \(!streamWorkspaceContextId\) return\b/u)
})

test('chat streaming wires only text typing through the scoped stream updater', () => {
  const streamingSource = readFileSync(
    resolve('src/renderer/src/hooks/chat/runtime/hooks/useChatStreaming.ts'),
    'utf8'
  )
  const typingCall =
    streamingSource.match(/const typing = useChatStreamingTypingFlush\(\{[\s\S]*?\n  \}\)/u)?.[0] ??
    ''
  const applicatorsCall =
    streamingSource.match(
      /const applicators = useChatStreamingEventApplicators\(\{[\s\S]*?\n  \}\)/u
    )?.[0] ?? ''
  const lifecycleCall =
    streamingSource.match(/const lifecycle = useChatStreamingLifecycle\(\{[\s\S]*?\n  \}\)/u)?.[0] ??
    ''

  assert.match(typingCall, /updateSession:\s*updateStreamSession/u)
  assert.match(applicatorsCall, /updateSession,\s*registry,/u)
  assert.doesNotMatch(applicatorsCall, /updateSession:\s*updateStreamSession/u)
  assert.match(lifecycleCall, /updateSession,\s*registry,/u)
  assert.doesNotMatch(lifecycleCall, /updateSession:\s*updateStreamSession/u)
})

test('workspace checkpoint diff capture resolves source session from stream scope once', () => {
  const streamingSource = readFileSync(
    resolve('src/renderer/src/hooks/chat/runtime/hooks/useChatStreaming.ts'),
    'utf8'
  )
  const checkpointDiffSource = readFileSync(WorkspaceCheckpointDiffCaptureSourcePath, 'utf8')
  const checkpointDiffCall =
    streamingSource.match(
      /const workspaceCheckpointDiff = useChatWorkspaceCheckpointDiffCapture\(\{[\s\S]*?\n  \}\)/u
    )?.[0] ?? ''

  assert.match(checkpointDiffCall, /updateSession,\s*\}/u)
  assert.doesNotMatch(checkpointDiffCall, /updateSession:\s*updateStreamSession/u)
  assert.match(checkpointDiffSource, /readChatStreamSourceSessionIdFromScope\(streamScopeId\)/u)
  assert.match(
    checkpointDiffSource,
    /applyDiffState\(updateSession,\s*sourceSessionId,/u
  )
})

test('live stream listener encodes workspace context ownership into the scope key', () => {
  const listenSource = readFileSync(StreamingListenSourcePath, 'utf8')

  // 归属直接编码进 scope key（sourceSessionId + sourceWorkspaceContextId），
  // 不再依赖任何并行 Map 旁路记忆。
  assert.match(
    listenSource,
    /getChatStreamScopeId\(sourceSessionId,\s*sourceWorkspaceContextId\)/u
  )
  assert.doesNotMatch(listenSource, /rememberChatStreamWorkspaceContext/u)
})

test('session list item status includes inactive workspace context activity', () => {
  const useChatSource = readFileSync(UseChatIndexSourcePath, 'utf8')

  assert.match(useChatSource, /const contextStreaming = session\.workspaceContexts\.some/u)
  assert.match(useChatSource, /isStreaming: session\.isStreaming \|\| contextStreaming/u)
  assert.match(useChatSource, /const contextHasMessages = session\.workspaceContexts\.some/u)
  assert.match(useChatSource, /isEmpty:\s*!\(sessionHasMessages \|\| contextHasMessages\)/u)
})

test('current chat context exposes the active workspace context view to the UI', () => {
  const useChatSource = readFileSync(UseChatIndexSourcePath, 'utf8')

  assert.match(
    useChatSource,
    /const currentWorkspaceSession = useMemo\(\s*\(\) =>\s*deriveSessionWorkspaceContextView\(/u
  )
  assert.match(useChatSource, /currentSession: currentWorkspaceSession/u)
  assert.match(useChatSource, /messages: currentWorkspaceSession\.messages/u)
  assert.match(useChatSource, /isStreaming: currentWorkspaceSession\.isStreaming/u)
  assert.match(useChatSource, /runtime: currentWorkspaceSession\.runtime/u)
  assert.match(
    useChatSource,
    /hasOlderMessages: \(currentWorkspaceSession\.messagePaging\?\.loadedFromIndex \?\? 0\) > 0/u
  )
})

test('sticky dock and context view mutations are scoped to the active workspace context', () => {
  const useChatSource = readFileSync(UseChatIndexSourcePath, 'utf8')

  assert.match(useChatSource, /const dismissStickyDockItem = useMemoizedFn/u)
  assert.match(useChatSource, /const workspaceContextId = session\.activeWorkspaceContextId/u)
  assert.match(
    useChatSource,
    /updateSessionWorkspaceContext\(\s*current,\s*workspaceContextId,\s*\(contextSession\)/u
  )
  assert.doesNotMatch(
    useChatSource,
    /updateSession\(sessionId,\s*\(session\)\s*=>\s*\(\{\s*\.\.\.session,\s*runtime:/u
  )
  assert.doesNotMatch(
    useChatSource,
    /updateSession\(session\.id,\s*\(current\)\s*=>\s*\(\{\s*\.\.\.current,\s*updatedAt:\s*Date\.now\(\),\s*contextView:/u
  )
})

test('stale user abort is cleared only for inactive fresh sends', () => {
  assert.equal(hasStaleUserAbortForFreshSend(createSession('aborted', false), true), true)
  assert.equal(hasStaleUserAbortForFreshSend(createSession('failed', false), true), true)
  assert.equal(hasStaleUserAbortForFreshSend(createSession('running', true), true), false)
  assert.equal(hasStaleUserAbortForFreshSend(createSession('running', true), false), false)
})
