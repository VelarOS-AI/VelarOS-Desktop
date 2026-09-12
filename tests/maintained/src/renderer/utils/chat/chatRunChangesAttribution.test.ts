import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import type {
  DesktopProjectRunChangesCaptureResult,
  ProjectCheckpointFileDiff,
  ProjectCheckpointTreeEntry,
  ProjectRunChangeFile,
} from '@velaros/ipc'

import { WorkspaceSpaceKind } from '../../../../../../src/shared/capabilities/DesktopCapabilityScopes'
import type {
  ChatMessage,
  ChatSession,
  ConversationCheckpoint,
  ConversationCheckpointRunFile,
  StoredChatSession,
} from '../../../../../../src/renderer/src/hooks/chat/runtime/models/chatTypes'
import {
  applyRunChangesCaptureErrorToSession,
  applyRunChangesCaptureToSession,
  findEndedRunCheckpoints,
  normalizeStoredCheckpointRunChanges,
} from '../../../../../../src/renderer/src/hooks/chat/state/session/chatProjectCheckpointDiff.pure'
import { createSession } from '../../../../../../src/renderer/src/hooks/chat/state/session/chatSessionFactories'
import { rewindSessionBeforeMessage } from '../../../../../../src/renderer/src/hooks/chat/state/session/chatSessionMessageState'
import {
  restoreSessionFromDisk,
  serializeSessionForDisk,
} from '../../../../../../src/renderer/src/hooks/chat/state/session/chatSessionPersistence'
import { readMessage } from '../../../../../../src/renderer/src/i18n'
import {
  NoRewindFileOutcome,
  resolveRewindFidelity,
  resolveRewindFileCapability,
  surveyRewindRemoval,
} from '../../../../../../src/renderer/src/utils/chat/chatHistoryRewind.utils'
import {
  collectRewindRoundChangedPaths,
  planRewindFileRestore,
} from '../../../../../../src/renderer/src/utils/chat/chatRewindFilePlan.utils'
import { buildRewindNoticeText } from '../../../../../../src/renderer/src/utils/chat/chatRewindNotice.utils'
import { buildMessageFileChangeSummaryModel } from '../../../../../../src/renderer/src/utils/chat/messageFileChangeSummary.utils'

const Root = '/repo'
const Oid = {
  base: 'a'.repeat(40),
  agent1: 'b'.repeat(40),
  agent2: 'c'.repeat(40),
  user: 'd'.repeat(40),
}

function blob(oid: string): ProjectCheckpointTreeEntry {
  return { mode: '100644', oid }
}

function runFile(
  path: string,
  before: Nullable<ProjectCheckpointTreeEntry>,
  after: Nullable<ProjectCheckpointTreeEntry>,
  attribution: 'agent' | 'mixed' = 'agent'
): ConversationCheckpointRunFile {
  return { root: Root, path, attribution, before, after }
}

function round(
  id: string,
  captureMessageCount: number,
  runChanges: ConversationCheckpoint['runChanges'],
  roots = [{ root: Root, commitId: 'e'.repeat(40) }]
): ConversationCheckpoint {
  return {
    id,
    label: id,
    createdAt: captureMessageCount,
    messageCount: captureMessageCount,
    captureMessageCount,
    cutoffTimestamp: captureMessageCount,
    workspaceSnapshot: { roots },
    workspaceSupported: roots.length > 0,
    runChanges,
  }
}

function captured(files: ConversationCheckpointRunFile[]): ConversationCheckpoint['runChanges'] {
  return { status: 'captured', capturedAt: 1, basis: 'observed', files }
}

function message(id: string, role: 'user' | 'assistant', text = id): ChatMessage {
  return {
    id,
    role,
    ...(role === 'user' ? { conversationKind: 'turn-input' as const } : {}),
    blocks: [{ type: 'text', text }],
    timestamp: 1,
  } as ChatMessage
}

function change(
  path: string,
  attribution: ProjectRunChangeFile['attribution'],
  lines: { additions: number; deletions: number }
): ProjectRunChangeFile {
  return {
    root: Root,
    path,
    patch: '',
    additions: lines.additions,
    deletions: lines.deletions,
    status: 'modified',
    binary: false,
    attribution,
    before: blob(Oid.base),
    after: blob(Oid.agent1),
  }
}

void describe('rewind file plan', () => {
  void test('undoes agent-only chains to before the agent’s first touch and keeps everything outside edits touched', () => {
    const plan = planRewindFileRestore([
      round(
        'r1',
        0,
        captured([
          runFile('edited.ts', blob(Oid.base), blob(Oid.agent1)),
          runFile('created.ts', null, blob(Oid.agent1)),
          runFile('deleted.ts', blob(Oid.base), null),
          runFile('between.ts', blob(Oid.base), blob(Oid.agent1)),
          runFile('mixed.ts', blob(Oid.base), blob(Oid.agent1), 'mixed'),
          runFile(
            'vendor/lib',
            { mode: '160000', oid: Oid.base },
            { mode: '160000', oid: Oid.agent1 }
          ),
        ])
      ),
      // 第二轮开跑前 between.ts 已不是第一轮 Agent 留下的样子：两轮之间被别人改过。
      round(
        'r2',
        4,
        captured([
          runFile('edited.ts', blob(Oid.agent1), blob(Oid.agent2)),
          runFile('between.ts', blob(Oid.user), blob(Oid.agent2)),
        ])
      ),
      // 还没收尾采集的一轮：认不出 Agent 改了什么，不撤回它的改动；没拍到快照的一轮不算旧检查点。
      round('r3', 8, { status: 'pending' }),
      round('r4', 10, undefined, []),
    ])

    assert.deepEqual(plan, {
      kind: 'agent-changes',
      restores: [
        { root: Root, path: 'edited.ts', expected: blob(Oid.agent2), target: blob(Oid.base) },
        { root: Root, path: 'created.ts', expected: blob(Oid.agent1), target: null },
        { root: Root, path: 'deleted.ts', expected: null, target: blob(Oid.base) },
      ],
      kept: [
        { root: Root, path: 'between.ts' },
        { root: Root, path: 'mixed.ts' },
      ],
    })
  })

  void test('a round recorded before attribution rewinds the whole checkpoint as before', () => {
    assert.deepEqual(
      planRewindFileRestore([
        round('legacy', 0, undefined),
        round('new', 2, captured([runFile('a.ts', blob(Oid.base), blob(Oid.agent1))])),
      ]),
      { kind: 'checkpoint' }
    )
  })

  void test('the rewind preview counts every file the agent changed, including command side effects', () => {
    const rounds = [
      round('r1', 0, captured([runFile('src/generated.ts', null, blob(Oid.agent1))])),
      round('r2', 2, captured([runFile('src/a.ts', blob(Oid.base), blob(Oid.agent1), 'mixed')])),
    ]
    assert.deepEqual(collectRewindRoundChangedPaths(rounds), ['src/generated.ts', 'src/a.ts'])

    const toolMessage = {
      ...message('assistant-1', 'assistant'),
      blocks: [
        {
          type: 'tool-call',
          toolCallId: 'edit',
          toolName: 'project:edit',
          args: {},
          result: { changedFiles: ['src/a.ts'] },
        },
      ],
    } as ChatMessage
    const survey = surveyRewindRemoval([message('user-1', 'user'), toolMessage], rounds)
    assert.deepEqual(survey.changedFilePaths, ['src/a.ts', 'src/generated.ts'])
    assert.deepEqual(
      resolveRewindFileCapability({
        space: WorkspaceSpaceKind.Project,
        checkpoint: rounds[0]!,
        changedFilePaths: survey.changedFilePaths,
        toolCallCount: survey.toolCallCount,
      }),
      { kind: 'restorable', changedFileCount: 2, rootCount: 1 }
    )
  })
})

void describe('round changes on the session', () => {
  function projectSession(): ChatSession {
    const session = createSession({
      id: 'session-1',
      space: WorkspaceSpaceKind.Project,
      projectRef: Root,
    })
    return {
      ...session,
      messages: [
        message('u1', 'user'),
        message('a1', 'assistant'),
        message('u2', 'user'),
        message('a2', 'assistant'),
      ],
      messageRunMarkers: [
        {
          messageId: 'a1',
          status: 'completed',
          detail: null,
          turnCount: 1,
          turnKind: 'turn',
          timestamp: 1,
        },
        {
          messageId: 'a2',
          status: 'aborted',
          detail: null,
          turnCount: 1,
          turnKind: 'turn',
          timestamp: 2,
        },
      ],
      checkpoints: {
        checkpoints: [
          round('r1', 0, captured([runFile('first.ts', blob(Oid.base), blob(Oid.agent1))])),
          round('r2', 2, { status: 'pending' }),
        ],
      },
    }
  }

  const capture: DesktopProjectRunChangesCaptureResult = {
    basis: 'observed',
    changes: [
      change('src/agent.ts', 'agent', { additions: 2, deletions: 1 }),
      change('src/mixed.ts', 'mixed', { additions: 9, deletions: 9 }),
    ],
    failedRoots: [],
  }

  void test('a finished round writes its agent files onto its checkpoint and its card onto its last marker', () => {
    const next = applyRunChangesCaptureToSession(projectSession(), 'r2', capture, 42)
    assert.deepEqual(next.checkpoints.checkpoints[1]!.runChanges, {
      status: 'captured',
      capturedAt: 42,
      basis: 'observed',
      files: [
        runFile('src/agent.ts', blob(Oid.base), blob(Oid.agent1)),
        runFile('src/mixed.ts', blob(Oid.base), blob(Oid.agent1), 'mixed'),
      ],
    })
    // 中止的一轮也挂上本轮改动；卡片上的改动不带快照对象。
    const diff = next.messageRunMarkers[1]!.workspaceCheckpointDiff
    assert.equal(diff?.attributionBasis, 'observed')
    assert.deepEqual(
      diff?.changes.map((entry) => [entry.path, entry.attribution, 'before' in entry]),
      [
        ['src/agent.ts', 'agent', false],
        ['src/mixed.ts', 'mixed', false],
      ]
    )
    assert.equal(next.messageRunMarkers[0]!.workspaceCheckpointDiff, undefined)
    // 已经采过：不会再被覆盖。
    assert.equal(applyRunChangesCaptureToSession(next, 'r2', capture, 43), next)
  })

  void test('a failed capture shows on the card but leaves the round waiting for another capture', () => {
    const next = applyRunChangesCaptureErrorToSession(projectSession(), 'r2', 'git failed', 42)
    assert.deepEqual(next.checkpoints.checkpoints[1]!.runChanges, { status: 'pending' })
    assert.equal(next.messageRunMarkers[1]!.workspaceCheckpointDiff?.error, 'git failed')
  })

  void test('a round is captured once its session goes from busy to idle, not while it waits for the user', () => {
    const idle = projectSession()
    const running = {
      ...idle,
      isStreaming: true,
      runtime: { ...idle.runtime, status: 'running' as const },
    }
    const awaiting = {
      ...idle,
      runtime: { ...idle.runtime, status: 'awaiting-confirmation' as const },
    }
    const aborted = { ...idle, runtime: { ...idle.runtime, status: 'aborted' as const } }

    assert.deepEqual(findEndedRunCheckpoints([running], [awaiting]), [])
    assert.deepEqual(findEndedRunCheckpoints([awaiting], [aborted]), [
      { sessionId: 'session-1', checkpointId: 'r2' },
    ])
    assert.deepEqual(findEndedRunCheckpoints([running], [aborted]), [
      { sessionId: 'session-1', checkpointId: 'r2' },
    ])
    // 已经闲着、或最新一轮已采过：没有要采的。
    assert.deepEqual(findEndedRunCheckpoints([aborted], [{ ...aborted, updatedAt: 9 }]), [])
    const capturedSession = applyRunChangesCaptureToSession(aborted, 'r2', capture, 42)
    assert.deepEqual(findEndedRunCheckpoints([running], [capturedSession]), [])
  })

  void test('rewinding removes the rounds from the target on and clears the kept target’s record', () => {
    const session = projectSession()
    const result = rewindSessionBeforeMessage(session, 'u2', 99)
    assert.ok(result)
    assert.deepEqual(
      result.removedRoundCheckpoints.map((checkpoint) => checkpoint.id),
      ['r2']
    )
    assert.equal(result.workspaceCheckpoint?.id, 'r2')
    // 回溯到的那一轮的检查点留着当还原点，但它的改动不再归到任何一轮头上。
    assert.deepEqual(result.session.checkpoints.checkpoints[1]!.runChanges, {
      status: 'captured',
      capturedAt: 99,
      basis: 'unknown',
      files: [],
    })
    assert.deepEqual(
      result.session.checkpoints.checkpoints[0]!.runChanges,
      session.checkpoints.checkpoints[0]!.runChanges
    )
  })

  void test('round records survive a restart, and damaged ones never fall back to a whole-root restore', () => {
    const session = applyRunChangesCaptureToSession(projectSession(), 'r2', capture, 42)
    const restored = restoreSessionFromDisk(
      JSON.parse(serializeSessionForDisk(session)) as StoredChatSession
    )
    assert.deepEqual(
      restored.checkpoints.checkpoints.map((checkpoint) => checkpoint.runChanges),
      session.checkpoints.checkpoints.map((checkpoint) => checkpoint.runChanges)
    )

    // 旧检查点：缺席照旧（整根还原）。
    assert.equal(normalizeStoredCheckpointRunChanges(undefined), undefined)
    // 读不懂的记录：当作这一轮没有可撤回的改动；读不懂的快照条目：那个文件按混改算。
    assert.deepEqual(normalizeStoredCheckpointRunChanges({ status: 'weird' }), {
      status: 'captured',
      capturedAt: 0,
      basis: 'unknown',
      files: [],
    })
    assert.deepEqual(
      normalizeStoredCheckpointRunChanges({
        status: 'captured',
        capturedAt: 5,
        basis: 'observed',
        files: [
          { root: Root, path: 'ok.ts', attribution: 'agent', before: blob(Oid.base), after: null },
          {
            root: Root,
            path: 'bad.ts',
            attribution: 'agent',
            before: { mode: 'x', oid: 'y' },
            after: null,
          },
          { root: Root, attribution: 'agent', before: null, after: null },
        ],
      }),
      {
        status: 'captured',
        capturedAt: 5,
        basis: 'observed',
        files: [runFile('ok.ts', blob(Oid.base), null), runFile('bad.ts', null, null, 'mixed')],
      }
    )
  })
})

void describe('file change card with attributed round changes', () => {
  function preview(path: string, beforeContent: string, afterContent: string) {
    return {
      changeId: `tx-${path}`,
      rootPath: Root,
      path: `${Root}/${path}`,
      beforeContent,
      afterContent,
      created: false,
      rolledBack: false,
      revertAvailable: true,
    }
  }

  function diff(
    path: string,
    attribution: ProjectCheckpointFileDiff['attribution'],
    lines: { additions: number; deletions: number }
  ): ProjectCheckpointFileDiff {
    return {
      root: Root,
      path,
      patch: '',
      additions: lines.additions,
      deletions: lines.deletions,
      status: 'modified',
      binary: false,
      ...(attribution ? { attribution } : {}),
    }
  }

  void test('lists only the agent’s files, counts mixed files by the agent’s own edits and flags them', () => {
    const model = buildMessageFileChangeSummaryModel(
      [preview('tool.ts', 'a\n', 'a\nb\n'), preview('mixed.ts', 'x\n', 'x\ny\n')] as never,
      [
        diff('tool.ts', 'agent', { additions: 1, deletions: 0 }),
        diff('mixed.ts', 'mixed', { additions: 30, deletions: 12 }),
        diff('command-output.ts', 'agent', { additions: 4, deletions: 0 }),
        diff('mixed-by-command.ts', 'mixed', { additions: 2, deletions: 2 }),
      ]
    )
    assert.deepEqual(
      model.entries.map((entry) => [entry.path, entry.added, entry.removed, entry.mixed]),
      [
        [`${Root}/tool.ts`, 1, 0, false],
        [`${Root}/mixed.ts`, 1, 0, true],
        [`${Root}/command-output.ts`, 4, 0, false],
        [`${Root}/mixed-by-command.ts`, 2, 2, true],
      ]
    )
    assert.deepEqual([model.totalAdded, model.totalRemoved], [8, 2])
  })

  void test('records written before attribution still merge the whole diff as before', () => {
    const model = buildMessageFileChangeSummaryModel(
      [preview('tool.ts', 'a\n', 'a\nb\n')] as never,
      [
        diff('tool.ts', undefined, { additions: 5, deletions: 5 }),
        diff('someone-else.ts', undefined, { additions: 3, deletions: 0 }),
      ]
    )
    assert.deepEqual(
      model.entries.map((entry) => [entry.path, entry.added, entry.removed, entry.mixed]),
      [
        [`${Root}/tool.ts`, 5, 5, false],
        [`${Root}/someone-else.ts`, 3, 0, false],
      ]
    )
  })
})

void describe('rewind notice and dialog copy', () => {
  const removed = [
    message('u1', 'user'),
    {
      ...message('a1', 'assistant'),
      blocks: [
        {
          type: 'tool-call',
          toolCallId: 'edit',
          toolName: 'project:edit',
          args: {},
          result: { changedFiles: ['src/a.ts'] },
        },
      ],
    } as ChatMessage,
  ]

  void test('says only the AI’s changes were undone and lists the files kept for outside edits', () => {
    const survey = surveyRewindRemoval(removed)
    const outcome = {
      ...NoRewindFileOutcome,
      attempted: true,
      restoredRootCount: 1,
      keptPaths: ['src/b.ts', 'notes.md'],
    }
    const notice = buildRewindNoticeText({
      locale: 'zh-CN',
      fidelity: resolveRewindFidelity({ survey, fileOutcome: outcome }),
      survey,
      fileOutcome: outcome,
    })
    assert.equal(
      notice?.summary,
      '已回退 1 轮对话（2 条消息）· AI 的改动已撤回，2 个文件因有 AI 之外的改动未回退'
    )
    assert.match(
      notice?.detail ?? '',
      /文件已还原：这几轮里 AI 改过的文件已撤回到它动手之前；AI 之外的改动/u
    )
    assert.match(notice?.detail ?? '', /以下文件在 AI 之外也被改过.*—— src\/b\.ts、notes\.md。/u)

    const clean = { ...NoRewindFileOutcome, attempted: true, restoredRootCount: 1 }
    const english = buildRewindNoticeText({
      locale: 'en-US',
      fidelity: 'files-restored',
      survey,
      fileOutcome: clean,
    })
    assert.equal(english?.summary, 'Rewound 1 turn(s), 2 message(s) · files restored')
    assert.match(english?.detail ?? '', /the files the AI changed in those turns were put back/u)
    assert.doesNotMatch(english?.detail ?? '', /also changed outside the AI/u)

    // 有早于改动归属的旧检查点：照旧整根还原，说明也照旧。
    const whole = { ...clean, scope: 'checkpoint' as const }
    assert.match(
      buildRewindNoticeText({
        locale: 'zh-CN',
        fidelity: 'files-restored',
        survey,
        fileOutcome: whole,
      })?.detail ?? '',
      /文件已还原：1 个项目根已恢复到该时点/u
    )

    // 上一次回退留下的错位跟着一起移除时，这次文件确实还原了就照实说还原了。
    const carried = surveyRewindRemoval([
      ...removed,
      { ...message('notice', 'user'), conversationKind: 'system-notice' } as ChatMessage,
    ])
    const carriedNotice = buildRewindNoticeText({
      locale: 'en-US',
      fidelity: resolveRewindFidelity({ survey: carried, fileOutcome: clean }),
      survey: carried,
      fileOutcome: clean,
    })
    assert.equal(carriedNotice?.summary, 'Rewound 1 turn(s), 3 message(s) · files restored')
    assert.match(carriedNotice?.detail ?? '', /earlier rewind notice/u)
  })

  void test('the rewind dialog promises only to undo the AI’s file changes', () => {
    assert.equal(
      readMessage('zh-CN', 'chat.rewindDialogRestoreFilesHint'),
      '同时撤回这几轮里 AI 对文件的改动，你自己的改动会保留。'
    )
    assert.equal(
      readMessage('en-US', 'chat.rewindDialogRestoreFilesHint'),
      "Also undo the AI's file changes from these turns. Your own edits are kept."
    )
    assert.equal(
      readMessage('zh-CN', 'chat.fileChangeSummaryMixedPathSuffix'),
      '（含 AI 之外的改动）'
    )
  })
})
