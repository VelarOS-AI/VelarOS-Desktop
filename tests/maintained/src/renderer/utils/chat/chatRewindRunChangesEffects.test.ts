import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { Result } from '@velaros-ai/core/result'
import { mock } from 'bun:test'

import type {
  DesktopProjectCheckpointPathRestoreRequest,
  DesktopProjectRunChangesCaptureRequest,
  ProjectCheckpointTreeEntry,
} from '@velaros/ipc'

import type {
  ChatSession,
  ConversationCheckpoint,
} from '../../../../../../src/renderer/src/hooks/chat/runtime/models/chatTypes'

const repository = fileURLToPath(new URL('../../../../../../', import.meta.url))
const Root = '/repo'
const calls: string[] = []

function blob(oid: string): ProjectCheckpointTreeEntry {
  return { mode: '100644', oid: oid.repeat(40) }
}

// 主进程那一侧由测试扮演：补采交回第二轮的改动，按路径撤回说 later.ts 收尾后被人改过。
mock.module(resolve(repository, 'src/renderer/src/ipc/index.ts'), () => ({
  rendererIpc: {
    project: {
      captureProjectRunChanges: async (request: DesktopProjectRunChangesCaptureRequest) => {
        calls.push(`capture ${request.checkpointId}`)
        return Result.ok({
          basis: 'observed',
          changes: [
            {
              root: Root,
              path: 'later.ts',
              patch: '',
              additions: 1,
              deletions: 0,
              status: 'modified',
              binary: false,
              attribution: 'agent',
              before: blob('b'),
              after: blob('c'),
            },
          ],
          failedRoots: [],
        })
      },
      restoreProjectCheckpointPaths: async (
        request: DesktopProjectCheckpointPathRestoreRequest
      ) => {
        calls.push(`restore paths ${request.paths.map((item) => item.path).join(',')}`)
        return Result.ok({
          restoredPaths: [{ root: Root, path: 'tracked.ts' }],
          changedSince: [{ root: Root, path: 'later.ts' }],
          failedRoots: [],
        })
      },
      restoreProjectCheckpoint: async () => {
        calls.push('restore checkpoint')
        return Result.ok({ restored: true, restoredRoots: 1, failedRoots: [] })
      },
    },
  },
}))

const { restoreRewoundRunChanges } =
  await import('../../../../../../src/renderer/src/hooks/chat/runtime/effects/chatRunChangesEffects')
const { setChatState } =
  await import('../../../../../../src/renderer/src/hooks/chat/runtime/models/chatStore')
const { createFreshFolder } =
  await import('../../../../../../src/renderer/src/hooks/chat/state/session/chatSessionFactories')

function round(
  id: string,
  runChanges: ConversationCheckpoint['runChanges']
): ConversationCheckpoint {
  return {
    id,
    label: id,
    createdAt: 0,
    messageCount: 0,
    captureMessageCount: 0,
    cutoffTimestamp: 0,
    workspaceSnapshot: { roots: [{ root: Root, commitId: 'e'.repeat(40) }] },
    workspaceSupported: true,
    runChanges,
  }
}

function useSession(checkpoints: ConversationCheckpoint[]): ChatSession {
  const { session, folder } = createFreshFolder({ projectRef: Root })
  const withCheckpoints = { ...session, checkpoints: { checkpoints } }
  setChatState({ sessions: [withCheckpoints], folders: [folder], activeFolderId: folder.id })
  return withCheckpoints
}

void describe('rewinding files with attributed rounds', () => {
  void test('captures the unfinished latest round, undoes only agent-only files and reports the kept ones', async () => {
    calls.length = 0
    const first = round('r1', {
      status: 'captured',
      capturedAt: 1,
      basis: 'observed',
      files: [
        {
          root: Root,
          path: 'tracked.ts',
          attribution: 'agent',
          before: blob('a'),
          after: blob('b'),
        },
        { root: Root, path: 'mixed.ts', attribution: 'mixed', before: blob('a'), after: blob('b') },
      ],
    })
    const second = round('r2', { status: 'pending' })
    const session = useSession([first, second])

    const outcome = await restoreRewoundRunChanges({
      sessionId: session.id,
      removedRounds: [first, second],
      restoreTarget: first,
    })

    assert.deepEqual(calls, ['capture r2', 'restore paths tracked.ts,later.ts'])
    assert.deepEqual(outcome, {
      attempted: true,
      restoredRootCount: 1,
      failedRoots: [],
      scope: 'agent-changes',
      keptPaths: ['mixed.ts', 'later.ts'],
    })
  })

  void test('a round recorded before attribution restores the whole checkpoint as before', async () => {
    calls.length = 0
    const legacy = round('old', undefined)
    const session = useSession([legacy])

    const outcome = await restoreRewoundRunChanges({
      sessionId: session.id,
      removedRounds: [legacy],
      restoreTarget: legacy,
    })

    assert.deepEqual(calls, ['restore checkpoint'])
    assert.deepEqual(outcome, {
      attempted: true,
      restoredRootCount: 1,
      failedRoots: [],
      scope: 'checkpoint',
      keptPaths: [],
    })
  })
})
