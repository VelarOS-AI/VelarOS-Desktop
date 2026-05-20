import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { draftResumeBrief, draftTargetDiagnostic } from '../../../../renderer/src/features/devConsole/models/devConsolePageComposerDrafts'
import {
  conversationScrollKey,
  targetChatScrollKey,
} from '../../../../renderer/src/features/devConsole/models/devConsolePageScrollKeys'
import { createDevConsoleTargetStatusFormatters } from '../../../../renderer/src/features/devConsole/models/devConsolePageStatusFormatters'
import {
  appendTargetChatSlice,
  targetChatDetailLines,
  targetChatReplyText,
} from '../../../../renderer/src/features/devConsole/models/devConsolePageTargetChatTranscript'
import { worktreeGitRefreshKey } from '../../../../renderer/src/features/devConsole/models/devConsolePageWorktreeGitDerived'
import { pickLatestExternalTaskDecision } from '../../../../renderer/src/features/devConsole/selfIteration/selfIterationExternalTaskDecision'
import { buildSupervisorLaneItems } from '../../../../renderer/src/features/devConsole/selfIteration/selfIterationSupervisorLane'
import type { MessageKey } from '../../../../renderer/src/i18n'
import type { SelfIterationEventRecord, SelfIterationTargetChatResult } from '../../../../shared/types'

function minimalTargetChatResult(overrides: Partial<SelfIterationTargetChatResult> = {}): SelfIterationTargetChatResult {
  return {
    generatedAt: 9,
    sent: true,
    error: null,
    debugPort: 9333,
    pageId: null,
    status: {
      available: true,
      version: 1,
      runtimeStatus: 'running',
      isStreaming: false,
      sessionId: 'ts',
      sessionKind: 'chat',
      messageCount: 2,
      lastUserText: null,
      lastAssistantText: 'hello',
      lastTraceSummary: 'trace',
      updatedAt: 1,
    },
    target: {
      status: 'running',
      command: 'cmd',
      cwd: '/p',
      pid: 12,
      logPath: '/l',
      remoteDebuggingPort: 9222,
      startedAt: 1,
      updatedAt: 2,
      exitedAt: null,
      exitCode: null,
      signal: null,
      recentOutput: '',
      error: null,
      workspace: {
        mode: 'worktree',
        sourceRoot: '/s',
        targetRoot: '/w',
        branchName: 'b',
        sessionBranchName: null,
        baseBranch: null,
        baseCommit: null,
        dirtySource: false,
        reused: false,
        createdAt: 1,
      },
    },
    ...overrides,
  }
}

function event(overrides: Partial<SelfIterationEventRecord> = {}): SelfIterationEventRecord {
  return {
    id: 'evt-1',
    runId: 'run-1',
    kind: 'note',
    title: 't',
    summary: 's',
    payload: {},
    createdAt: 1,
    ...overrides,
  }
}

test('conversationScrollKey joins all parts in fixed order', () => {
  assert.equal(
    conversationScrollKey({
      sessionId: 's1',
      messageCount: 2,
      lastMessageId: 'm1',
      lastMessageBlockCount: 1,
      lastBlockType: 'text',
      lastBlockTextLength: 12,
      queuedMessageCount: 0,
      lastQueuedMessageId: '',
      runtimeStatus: 'running',
      awaitingInputQuestion: '',
      awaitingConfirmationMessage: '',
    }),
    's1:2:m1:1:text:12:0::running::'
  )
})

test('targetChatScrollKey includes sending token', () => {
  assert.equal(
    targetChatScrollKey({
      sessionId: 's1',
      transcriptLength: 3,
      lastEntryId: 'e1',
      lastEntryTextLength: 10,
      lastEntryDetailLength: 4,
      sendingToken: 'sending',
    }),
    's1:3:e1:10:4:sending'
  )
})

test('worktreeGitRefreshKey stringifies workspaceVersion', () => {
  assert.equal(
    worktreeGitRefreshKey({
      sessionId: 'sid',
      workspaceVersion: 7,
      latestUserMessageId: 'u1',
      lastRunFinishedAt: 't0',
      runtimeStatus: 'idle',
      targetWorkspaceRoot: '/w',
      targetWorkspaceMode: 'worktree',
      targetBranchName: 'feat/x',
    }),
    'sid:7:u1:t0:idle:/w:worktree:feat/x'
  )
})

test('createDevConsoleTargetStatusFormatters maps known runtime and process enums', () => {
  const echo = (key: MessageKey) => key
  const fmt = createDevConsoleTargetStatusFormatters(echo)
  assert.equal(fmt.formatTargetProcessStatus('running'), 'devConsole.targetProcessStatus.running')
  assert.equal(fmt.formatTargetRuntimeStatus('awaiting-input'), 'status.awaitingInput')
  assert.equal(fmt.formatTargetWatchdogStatus('stale'), 'devConsole.targetWatchdogStatus.stale')
  assert.equal(fmt.formatTargetProcessStatus('custom-unknown'), 'custom unknown')
})

test('pickLatestExternalTaskDecision builds a repair handoff from gateway ledger events', () => {
  const accepted = event({
    id: 'accepted',
    createdAt: 1,
    kind: 'user-command',
    payload: {
      taskId: 'self-task-1',
      request: {
        objective: 'Fix failing self iteration task.',
        mode: 'verify',
        workspaceRoot: '/repo',
        maxRounds: 1,
        qualityPolicy: 'changed',
        allowPromotion: false,
        requiredEvidence: ['tests'],
      },
    },
  })
  const checked = event({
    id: 'checked',
    createdAt: 2,
    kind: 'verification',
    payload: {
      taskId: 'self-task-1',
      evaluation: {
        schemaVersion: 1,
        kind: 'velaros.selfIterationTaskEvaluation',
        generatedAt: '2026-05-19T00:00:00.000Z',
        taskId: 'self-task-1',
        runId: 'run-1',
        outcome: 'needs-repair',
        primaryCategory: 'test-failure',
        confidence: 'high',
        summary: 'Focused test failed.',
        signals: ['quality.status=failed'],
        nextActions: ['Repair and rerun focused tests.'],
      },
      runnerExecution: {
        schemaVersion: 1,
        kind: 'velaros.selfIterationTaskRunnerExecution',
        generatedAt: '2026-05-19T00:00:01.000Z',
        taskId: 'self-task-1',
        runId: 'run-1',
        sessionId: 'gateway:self-task-1',
        status: 'completed',
        dispatchStatus: 'prepared',
        executionId: 'exec-1',
        startedAt: '2026-05-19T00:00:00.000Z',
        completedAt: '2026-05-19T00:00:01.000Z',
        textPreview: 'done',
        eventCounts: {},
        error: null,
        nextActions: [],
      },
      qualityEvidence: {
        schemaVersion: 1,
        kind: 'velaros.selfIterationTaskQualityEvidence',
        generatedAt: '2026-05-19T00:00:01.000Z',
        taskId: 'self-task-1',
        runId: 'run-1',
        source: 'latest-quality-run',
        status: 'available',
        qualityRunId: 'quality-1',
        qualityStatus: 'failed',
        qualityCommand: 'bun run quality:changed -- --quality-policy focused',
        completedAt: '2026-05-19T00:00:01.000Z',
        isFreshForRunner: true,
        freshnessReason: 'Quality run completed after runner.',
        runJsonPath: '.velaros/test-runs/quality-1/run.json',
        summaryPath: '.velaros/test-runs/quality-1/summary.md',
        htmlPath: '.velaros/test-runs/quality-1/html/index.html',
        requiredSuites: ['test:self-iteration'],
        testSummary: null,
        qualityAssessment: null,
        nextActions: ['Repair and rerun focused tests.'],
        error: null,
      },
    },
  })

  const decision = pickLatestExternalTaskDecision([accepted, checked])
  assert.equal(decision?.recommendedAction, 'repair')
  assert.equal(decision?.runId, 'run-1')
  assert.equal(decision?.runnerStatus, 'completed')
  assert.equal(decision?.qualityEvidence?.qualityRunId, 'quality-1')
  assert.deepEqual(decision?.signals, ['quality.status=failed'])
  assert.equal(decision?.recentEvents.length, 2)
  assert.equal(decision?.repairRequest?.mode, 'repair')
  assert.equal(decision?.repairRequest?.workspaceRoot, '/repo')
  assert.match(decision?.repairRequest?.objective ?? '', /Focused test failed/)
  assert.deepEqual(decision?.repairRequest?.requiredEvidence, [
    'tests',
    'diff',
    'quality-report',
  ])
})

test('pickLatestExternalTaskDecision reports passed external tasks as stopped', () => {
  const decision = pickLatestExternalTaskDecision([
    event({
      createdAt: 3,
      kind: 'verification',
      payload: {
        taskId: 'self-task-pass',
        evaluation: {
          schemaVersion: 1,
          kind: 'velaros.selfIterationTaskEvaluation',
          generatedAt: '2026-05-19T00:00:00.000Z',
          taskId: 'self-task-pass',
          runId: 'run-1',
          outcome: 'passed',
          primaryCategory: 'none',
          confidence: 'high',
          summary: 'Quality gate passed.',
          signals: [],
          nextActions: [],
        },
      },
    }),
  ])

  assert.equal(decision?.recommendedAction, 'stop-passed')
  assert.equal(decision?.repairRequest, null)
})

test('buildSupervisorLaneItems extracts auditable external supervisor controls', () => {
  const items = buildSupervisorLaneItems([
    event({
      id: 'abort',
      createdAt: 5,
      kind: 'abort',
      title: 'Run aborted',
      summary: '外部 supervisor 停止卡住的内部 AI。',
      payload: {
        action: 'abort-run',
        requestedBy: 'external-ai',
        delivery: 'ledger-only',
        stopTarget: true,
        forceTarget: false,
      },
    }),
    event({
      id: 'turn',
      createdAt: 4,
      kind: 'note',
      title: 'Supervisor turn recorded',
      payload: {
        action: 'record-supervisor-turn',
        taskId: 'self-task-1',
        requestedBy: 'external-ai',
        delivery: 'ledger-only',
        observed: '内部 AI 已完成修复但还没有质量证据。',
        decision: '外部 supervisor 先运行 focused 质量门禁。',
        actionSummary: '调用 run-quality。',
        nextWatch: '等待 quality run 事件。',
      },
    }),
    event({
      id: 'quality',
      createdAt: 3,
      kind: 'verification',
      title: 'Supervisor quality run recorded',
      payload: {
        action: 'run-quality',
        taskId: 'self-task-1',
        requestedBy: 'external-ai',
        delivery: 'external-executed',
        qualityRunId: 'quality-1',
        status: 'failed',
        suiteIds: ['test:self-iteration'],
      },
    }),
    event({
      id: 'noise',
      createdAt: 2,
      kind: 'note',
      payload: {
        status: 'completed',
      },
    }),
    event({
      id: 'approval',
      createdAt: 1,
      kind: 'user-command',
      title: 'Supervisor approval granted',
      payload: {
        action: 'provide-approval',
        taskId: 'self-task-1',
        requestedBy: 'external-ai',
        delivery: 'ledger-only',
        decision: 'approved',
        riskLevel: 'low',
        target: 'workspace-edit',
      },
    }),
  ])

  assert.equal(items.length, 4)
  assert.equal(items[0]?.action, 'abort-run')
  assert.equal(items[0]?.tone, 'warning')
  assert.equal(items[0]?.details.some((detail) => detail.key === 'stopTarget'), true)
  assert.equal(items[1]?.action, 'record-supervisor-turn')
  assert.equal(items[1]?.tone, 'active')
  assert.equal(items[1]?.details.some((detail) => detail.key === 'observed'), true)
  assert.equal(items[2]?.action, 'run-quality')
  assert.equal(items[2]?.tone, 'error')
  assert.equal(items[2]?.details.some((detail) => detail.key === 'qualityRun'), true)
  assert.equal(items[3]?.action, 'provide-approval')
  assert.equal(items[3]?.tone, 'success')
})

test('appendTargetChatSlice appends user and assistant rows', () => {
  const result = minimalTargetChatResult({ error: null })
  const rows = appendTargetChatSlice([], {
    hostText: 'ping',
    replyText: 'pong',
    detail: 'meta',
    result,
    now: 1000,
  })
  assert.equal(rows.length, 2)
  assert.equal(rows[0]?.role, 'user')
  assert.equal(rows[0]?.text, 'ping')
  assert.equal(rows[1]?.role, 'assistant')
  assert.equal(rows[1]?.text, 'pong')
  assert.equal(rows[1]?.detail, 'meta')
})

test('appendTargetChatSlice keeps at most 48 entries', () => {
  const base = Array.from({ length: 47 }, (_, i) => ({
    id: `u-${i}`,
    role: 'user' as const,
    text: 'x',
    detail: null as Nullable<string>,
    timestamp: i,
  }))
  const result = minimalTargetChatResult()
  const rows = appendTargetChatSlice(base, {
    hostText: 'a',
    replyText: 'b',
    detail: 'c',
    result,
    now: 99,
  })
  assert.equal(rows.length, 48)
})

test('targetChatReplyText prefers errors and fallbacks', () => {
  const echo = (key: MessageKey) => key as string
  assert.equal(
    targetChatReplyText({ ...minimalTargetChatResult(), error: 'boom' }, echo),
    'boom'
  )
  const noText = targetChatReplyText(
    {
      ...minimalTargetChatResult(),
      status: { ...minimalTargetChatResult().status!, lastAssistantText: null },
    },
    echo
  )
  assert.equal(noText, 'devConsole.targetChatNoReply')

  const notSent = targetChatReplyText(
    {
      ...minimalTargetChatResult(),
      sent: false,
      status: { ...minimalTargetChatResult().status!, lastAssistantText: null },
    },
    echo
  )
  assert.equal(notSent, 'devConsole.targetChatNotSent')
})

test('draftResumeBrief prefixes resume brief with Self Lab header', () => {
  const text = draftResumeBrief('resume-body')
  assert.ok(text.startsWith('[Self Lab / 开发自迭代续接命令]'))
  assert.ok(text.includes('resume-body'))
  assert.ok(text.includes('bun run check:architecture'))
})

test('draftTargetDiagnostic embeds diagnostic resume prompt', () => {
  const text = draftTargetDiagnostic('diag-lines')
  assert.ok(text.includes('[Self Lab / 分身运行诊断]'))
  assert.ok(text.endsWith('diag-lines'))
})

test('targetChatDetailLines joins runtime, branch, and trace lines', () => {
  const echo = (key: MessageKey) => key as string
  const fmt = createDevConsoleTargetStatusFormatters(echo)
  const detail = targetChatDetailLines(minimalTargetChatResult(), fmt, echo)
  assert.ok(detail.includes('devConsole.targetChatRuntime'))
  assert.ok(detail.includes('status.running'))
  assert.ok(detail.includes('devConsole.targetChatBranch'))
  assert.ok(detail.includes('b'))
  assert.ok(detail.includes('devConsole.targetChatLastTrace'))
})
