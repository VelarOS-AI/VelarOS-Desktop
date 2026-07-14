import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import type { ChatMessage, WorkspaceCheckpointFileDiff } from '@velaros/core/types'

import {
  buildWorkbenchAiChangeArchive,
  getWorkbenchAiChangeSnapshotRequestKey,
  listWorkbenchAiChangeArchiveRounds,
} from '@/features/workbench/models/chat/workbenchAiChangeArchive'
import type { ChatFolder, ChatSession } from '@/hooks/chat/runtime/models/chatTypes'

const projectRoot = '/workspace/project'

function userMessage(id: string, runId: string, timestamp: number, text: string): ChatMessage {
  return {
    id,
    runId,
    role: 'user',
    timestamp,
    blocks: [{ type: 'text', text }],
  }
}

function assistantChangeMessage(input: {
  id: string
  runId: string
  timestamp: number
  changeId: string
  path: string
}): ChatMessage {
  return {
    id: input.id,
    runId: input.runId,
    role: 'assistant',
    timestamp: input.timestamp,
    blocks: [
      {
        type: 'tool-call',
        toolCallId: `tool-${input.id}`,
        toolName: 'write',
        args: {},
        result: {
          fileChanges: [
            {
              change: {
                changeId: input.changeId,
                path: input.path,
                created: false,
              },
            },
          ],
        },
      },
    ],
  }
}

function folder(input: {
  id: string
  memberSessionIds: string[]
  root?: string
  archived?: boolean
  updatedAt?: number
}): ChatFolder {
  return {
    id: input.id,
    title: `Conversation ${input.id}`,
    archivedAt: input.archived ? 100 : null,
    memberSessionIds: input.memberSessionIds,
    surfaceScope: {
      surface: 'workbench',
      projectRoot: input.root ?? projectRoot,
    },
    updatedAt: input.updatedAt ?? 100,
  } as ChatFolder
}

function session(input: {
  id: string
  folderId: string
  messages: ChatMessage[]
  workerMessages?: ChatMessage[]
  workspaceDiff?: WorkspaceCheckpointFileDiff
}): ChatSession {
  const lastMessage = input.messages.at(-1)
  return {
    id: input.id,
    folderId: input.folderId,
    rootPath: projectRoot,
    messages: input.messages,
    workerThreads: input.workerMessages?.length
      ? [{ threadId: 'worker-1', messages: input.workerMessages }]
      : [],
    messageRunMarkers:
      input.workspaceDiff && lastMessage
        ? [
            {
              messageId: lastMessage.id,
              status: 'completed',
              detail: null,
              turnCount: 1,
              turnKind: 'turn',
              timestamp: lastMessage.timestamp,
              workspaceCheckpointDiff: {
                capturedAt: lastMessage.timestamp,
                changes: [input.workspaceDiff],
                failedRoots: [],
                error: null,
              },
            },
          ]
        : [],
  } as unknown as ChatSession
}

void describe('buildWorkbenchAiChangeArchive', () => {
  void it('groups every project conversation by user round and merges a round file timeline', () => {
    const firstUser = userMessage('u1', 'run-1', 10, 'Change the first file')
    const firstChange = assistantChangeMessage({
      id: 'a1',
      runId: 'run-1',
      timestamp: 11,
      changeId: 'change-1',
      path: `${projectRoot}/src/a.ts`,
    })
    const secondUser = userMessage('u2', 'run-2', 20, 'Change it again')
    const secondChange = assistantChangeMessage({
      id: 'a2',
      runId: 'run-2',
      timestamp: 21,
      changeId: 'change-2',
      path: 'src/a.ts',
    })
    const secondChangeAgain = assistantChangeMessage({
      id: 'a3',
      runId: 'run-2',
      timestamp: 22,
      changeId: 'change-3',
      path: 'src/a.ts',
    })
    const diff: WorkspaceCheckpointFileDiff = {
      root: projectRoot,
      path: 'src/a.ts',
      patch: '@@ -1 +1 @@\n-old\n+new',
      additions: 1,
      deletions: 1,
      status: 'modified',
      binary: false,
    }
    const currentSession = session({
      id: 'session-current',
      folderId: 'current',
      messages: [secondUser, secondChange, secondChangeAgain],
      workerMessages: [
        assistantChangeMessage({
          id: 'a-worker',
          runId: 'run-2',
          timestamp: 21.5,
          changeId: 'change-worker',
          path: 'src/worker.ts',
        }),
      ],
      workspaceDiff: diff,
    })
    const archivedSession = session({
      id: 'session-archived',
      folderId: 'archived',
      messages: [
        userMessage('u-archived', 'run-archived', 5, 'Archived change'),
        assistantChangeMessage({
          id: 'a-archived',
          runId: 'run-archived',
          timestamp: 6,
          changeId: 'change-archived',
          path: 'src/archived.ts',
        }),
      ],
    })

    const archive = buildWorkbenchAiChangeArchive({
      folders: [
        folder({ id: 'current', memberSessionIds: [currentSession.id], updatedAt: 200 }),
        folder({
          id: 'archived',
          memberSessionIds: [archivedSession.id],
          archived: true,
        }),
        folder({ id: 'other-project', memberSessionIds: [], root: '/workspace/other' }),
      ],
      sessions: [currentSession, archivedSession],
      projectRoot,
      olderMessagesBySession: new Map([[currentSession.id, [firstUser, firstChange]]]),
    })

    assert.equal(archive.conversations.length, 2)
    assert.equal(archive.roundCount, 3)
    assert.equal(archive.fileCount, 4)

    const currentConversation = archive.conversations[0]
    assert.equal(currentConversation?.id, 'current')
    assert.deepEqual(
      currentConversation?.rounds.map((round) => round.number),
      [2, 1]
    )
    assert.equal(currentConversation?.rounds[0]?.entries.length, 2)
    assert.deepEqual(
      currentConversation?.rounds[0]?.entries[0]?.snapshotRefs.map((ref) => ref.changeId),
      ['change-2', 'change-3']
    )
    assert.equal(currentConversation?.rounds[0]?.entries[0]?.workspaceDiff?.patch, diff.patch)
    assert.equal(currentConversation?.rounds[0]?.entries[1]?.path, 'src/worker.ts')
    assert.equal(archive.conversations[1]?.archived, true)

    const displayRounds = listWorkbenchAiChangeArchiveRounds(archive)
    assert.deepEqual(
      displayRounds.map((item) => item.number),
      [1, 2, 3]
    )
    assert.deepEqual(
      displayRounds.map((item) => item.round.timestamp),
      [5, 10, 20]
    )
    assert.equal(new Set(displayRounds.map((item) => item.id)).size, 3)
  })

  void it('keeps the snapshot request stable across archive rebuilds until refs change', () => {
    const firstUser = userMessage('u1', 'run-1', 10, 'Change the file')
    const firstChange = assistantChangeMessage({
      id: 'a1',
      runId: 'run-1',
      timestamp: 11,
      changeId: 'change-1',
      path: 'src/a.ts',
    })
    const testFolder = folder({ id: 'current', memberSessionIds: ['session-current'] })
    const buildArchive = (messages: ChatMessage[]) =>
      buildWorkbenchAiChangeArchive({
        folders: [testFolder],
        sessions: [session({ id: 'session-current', folderId: 'current', messages })],
        projectRoot,
      })
    const getEntry = (messages: ChatMessage[]) =>
      buildArchive(messages).conversations[0]?.rounds[0]?.entries[0] ?? null

    const firstEntry = getEntry([firstUser, firstChange])
    const rebuiltEntry = getEntry([firstUser, firstChange])
    assert.notEqual(firstEntry, rebuiltEntry)
    assert.equal(
      getWorkbenchAiChangeSnapshotRequestKey(firstEntry),
      getWorkbenchAiChangeSnapshotRequestKey(rebuiltEntry)
    )

    const nextChange = assistantChangeMessage({
      id: 'a2',
      runId: 'run-1',
      timestamp: 12,
      changeId: 'change-2',
      path: 'src/a.ts',
    })
    assert.notEqual(
      getWorkbenchAiChangeSnapshotRequestKey(firstEntry),
      getWorkbenchAiChangeSnapshotRequestKey(getEntry([firstUser, firstChange, nextChange]))
    )
  })
})
