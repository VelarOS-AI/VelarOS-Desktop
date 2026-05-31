import { AppError } from '@shared/error'
import type { AppLocale } from '@shared/types'
import { useMemoizedFn } from '@hooks/ahooks'
import {
  ensureBranchWorktree,
  removeBranchWorktree,
  setActiveWorkspaceRoot,
} from '@hooks/chat/runtime/effects/chatExecutionBranchEffects'
import {
  captureWorkspaceCheckpoint,
  deleteWorkspaceCheckpoints,
} from '@hooks/chat/runtime/effects/chatExecutionCheckpointEffects'
import type { ChatSession, ChatState } from '@hooks/chat/runtime/models/chatTypes'
import { readMessage } from '@/i18n'

import { genId, getActiveSession } from '../../../state/session/chatSessionState'
import {
  buildBranchName,
  createBranchFromCurrent,
  findBranch,
  isMainBranch,
  removeBranch,
  renameBranch,
  setBranchWorktreePath,
  switchToBranch,
} from '../../../state/session/sessionBranches.pure'

import type { WithWorkspaceMutationLock } from './workspaceMutationLock'

export interface UseChatExecutionBranchesParams {
  locale: AppLocale
  stateRef: { current: ChatState }
  streamingRef: { current: boolean }
  bumpConversationVersion: () => void
  updateSession: (sessionId: string, updater: (session: ChatSession) => ChatSession) => void
  withWorkspaceMutationLock: WithWorkspaceMutationLock
}

export interface UseChatExecutionBranchesReturn {
  createSessionBranch: (name?: LooseOptional<string>) => Promise<void>
  switchSessionBranch: (branchId: string) => Promise<void>
  renameSessionBranch: (branchId: string, name: string) => void
  deleteSessionBranch: (branchId: string) => Promise<void>
}

function hasActiveRun(session: ChatSession, streaming: boolean): boolean {
  return (
    streaming ||
    session.isStreaming ||
    session.runtime.status === 'running' ||
    session.runtime.status === 'awaiting-confirmation' ||
    session.runtime.status === 'awaiting-input'
  )
}

export function useChatExecutionBranches({
  locale,
  stateRef,
  streamingRef,
  bumpConversationVersion,
  updateSession,
  withWorkspaceMutationLock,
}: UseChatExecutionBranchesParams): UseChatExecutionBranchesReturn {
  const assertIdle = useMemoizedFn((session: ChatSession): void => {
    if (hasActiveRun(session, streamingRef.current)) {
      throw new AppError('VALIDATION', readMessage(locale, 'chat.branchWhileActive'))
    }
  })

  const createSessionBranch = useMemoizedFn(
    async (name?: LooseOptional<string>): Promise<void> => {
      await withWorkspaceMutationLock(async () => {
        const session = getActiveSession(stateRef.current)
        const sessionId = session.id
        assertIdle(session)

        const branchId = `branch-${genId()}`
        const branchName = buildBranchName(name, Date.now())

        const sourceRoot = session.workspaceSourceRoot
        const baseCheckpointId = genId()
        const capture = await captureWorkspaceCheckpoint({
          sessionId,
          checkpointId: baseCheckpointId,
          label: branchName,
        })

        let worktreePath: Nullable<string> = null
        if (isPresent(sourceRoot) && capture.supported && capture.ref.kind === 'git') {
          const ensured = await ensureBranchWorktree({
            sessionId,
            sourceRoot,
            branchId,
            baseCommit: capture.ref.commitId,
          })
          worktreePath = ensured.worktreePath
          if (!ensured.supported || !isPresent(worktreePath)) {
            throw new AppError('PLATFORM', readMessage(locale, 'chat.branchWorktreeFailed'))
          }
        }

        updateSession(sessionId, (current) =>
          createBranchFromCurrent(current, {
            id: branchId,
            name: branchName,
            currentWorkspace: {
              ref: capture.ref,
              checkpointId: capture.supported ? baseCheckpointId : null,
            },
            worktreePath,
          })
        )
        if (isPresent(worktreePath)) {
          await setActiveWorkspaceRoot(sessionId, worktreePath, 'branch-managed')
        }
        bumpConversationVersion()
      })
    }
  )

  const switchSessionBranch = useMemoizedFn(async (branchId: string): Promise<void> => {
    await withWorkspaceMutationLock(async () => {
      const session = getActiveSession(stateRef.current)
      const sessionId = session.id
      if (branchId === session.activeBranchId) {
        return
      }
      assertIdle(session)

      const target = findBranch(session, branchId)
      if (!isPresent(target) || !isPresent(target.state)) {
        throw new AppError('NOT_FOUND', readMessage(locale, 'chat.branchNotFound'))
      }

      const sourceRoot = session.workspaceSourceRoot

      let targetRoot: Nullable<string> = null
      let resolvedWorktreePath = target.worktreePath
      if (isMainBranch(target)) {
        targetRoot = sourceRoot
      } else if (isPresent(resolvedWorktreePath)) {
        targetRoot = resolvedWorktreePath
      } else if (isPresent(sourceRoot)) {
        const baseCommit =
          target.state.workspaceRef.kind === 'git' ? target.state.workspaceRef.commitId : null
        const ensured = await ensureBranchWorktree({
          sessionId,
          sourceRoot,
          branchId,
          baseCommit,
        })
        if (!ensured.supported || !isPresent(ensured.worktreePath)) {
          throw new AppError('PLATFORM', readMessage(locale, 'chat.branchWorktreeFailed'))
        }
        resolvedWorktreePath = ensured.worktreePath
        targetRoot = resolvedWorktreePath
      }

      updateSession(sessionId, (current) => {
        const switched = switchToBranch(current, branchId, {
          ref: { kind: 'unsupported' },
          checkpointId: null,
        })
        if (!isPresent(switched)) {
          return current
        }
        return setBranchWorktreePath(switched, branchId, resolvedWorktreePath)
      })
      if (isPresent(targetRoot)) {
        const scope = isMainBranch(target) ? 'user' : 'branch-managed'
        await setActiveWorkspaceRoot(sessionId, targetRoot, scope)
      }
      bumpConversationVersion()
    })
  })

  const renameSessionBranch = useMemoizedFn((branchId: string, name: string): void => {
    const session = getActiveSession(stateRef.current)
    updateSession(session.id, (current) => renameBranch(current, branchId, name))
    bumpConversationVersion()
  })

  const deleteSessionBranch = useMemoizedFn(async (branchId: string): Promise<void> => {
    await withWorkspaceMutationLock(async () => {
      const session = getActiveSession(stateRef.current)
      const sessionId = session.id
      if (branchId === session.activeBranchId) {
        throw new AppError('VALIDATION', readMessage(locale, 'chat.branchDeleteActive'))
      }
      const target = findBranch(session, branchId)
      if (!isPresent(target)) {
        return
      }

      const sourceRoot = session.workspaceSourceRoot
      if (!isMainBranch(target) && isPresent(sourceRoot)) {
        await removeBranchWorktree({ sessionId, sourceRoot, branchId })
      }

      const result = removeBranch(session, branchId)
      updateSession(sessionId, () => result.session)
      if (!result.evicted.isEmpty) {
        void deleteWorkspaceCheckpoints(
          sessionId,
          result.evicted.map((entry) => ({ checkpointId: entry.checkpointId, ref: entry.ref }))
        )
      }
      bumpConversationVersion()
    })
  })

  return {
    createSessionBranch,
    switchSessionBranch,
    renameSessionBranch,
    deleteSessionBranch,
  }
}
