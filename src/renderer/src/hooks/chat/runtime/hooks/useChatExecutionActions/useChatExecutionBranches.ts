import { AppError } from '@velaros/core/error'
import type { AppLocale } from '@velaros/core/types'

import { useMemoizedFn } from '@hooks/ahooks'
import {
  captureWorkspaceCheckpoint,
  deleteWorkspaceCheckpoints,
  restoreWorkspaceCheckpoint,
} from '@hooks/chat/runtime/effects/chatExecutionCheckpointEffects'
import type { ChatSession, ChatState } from '@hooks/chat/runtime/models/chatTypes'
import { readMessage, translateMessage } from '@/i18n'
import { canMutateSessionBranches } from '@/utils/chat/chatBranchControl.utils'

import { genId, getActiveSession } from '../../../state/session/chatSessionState'
import {
  buildBranchName,
  createBranchFromSource,
  findBranch,
  removeBranch,
  renameBranch,
  switchToBranch,
} from '../../../state/session/sessionBranches.pure'
import {
  type BranchCreateLimitReason,
  branchHasChildren,
  canCreateBranchFrom,
  SessionBranchMaxDepth,
  SessionBranchMaxRetained,
} from '../../../state/session/sessionBranchTree.pure'

import type { SessionBranchSwitchOptions } from './types'
import type { WithWorkspaceMutationLock } from './workspaceMutationLock'

/**
 * 会话内分支（session 级「类 git」分支）的执行动作（原地多根影子快照）。
 *
 * 切换 = 捕获离开分支的多根快照 → 原地把各 git 仓库工作树切到目标分支快照。
 * 不建 worktree、不切活动根、不碰 node_modules；多仓库一起切。非 git 根退化为仅对话分支。
 */

export interface UseChatExecutionBranchesParams {
  locale: AppLocale
  stateRef: { current: ChatState }
  streamingRef: { current: boolean }
  bumpConversationVersion: () => void
  updateSession: (sessionId: string, updater: (session: ChatSession) => ChatSession) => void
  withWorkspaceMutationLock: WithWorkspaceMutationLock
}

export interface UseChatExecutionBranchesReturn {
  createSessionBranch: (name: string, sourceBranchId?: LooseOptional<string>) => Promise<void>
  switchSessionBranch: (branchId: string, options?: SessionBranchSwitchOptions) => Promise<void>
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

function branchLimitMessage(locale: AppLocale, reason: BranchCreateLimitReason): string {
  switch (reason) {
    case 'max-depth':
      return translateMessage(locale, 'chat.branchMaxDepth', { max: String(SessionBranchMaxDepth) })
    case 'max-count':
      return translateMessage(locale, 'chat.branchMaxCount', { max: String(SessionBranchMaxRetained) })
    default:
      return readMessage(locale, 'chat.branchNotFound')
  }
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

  const assertSessionBranchMutationsAllowed = useMemoizedFn((session: ChatSession): void => {
    if (!canMutateSessionBranches(session)) {
      throw new AppError('VALIDATION', readMessage(locale, 'chat.branchSystemOnly'))
    }
  })

  const createSessionBranch = useMemoizedFn(
    async (name: string, sourceBranchId?: LooseOptional<string>): Promise<void> => {
      const normalized = name.replace(/\s+/g, ' ').trim()
      if (normalized.isBlank) {
        throw new AppError('VALIDATION', readMessage(locale, 'chat.branchNameRequired'))
      }

      await withWorkspaceMutationLock(async () => {
        const session = getActiveSession(stateRef.current)
        const sessionId = session.id
        assertSessionBranchMutationsAllowed(session)
        assertIdle(session)

        const sourceId = sourceBranchId ?? session.activeBranchId
        const limit = canCreateBranchFrom(session, sourceId)
        if (!limit.allowed) {
          throw new AppError('VALIDATION', branchLimitMessage(locale, limit.reason))
        }

        const source = findBranch(session, sourceId)
        if (!isPresent(source)) {
          throw new AppError('NOT_FOUND', readMessage(locale, 'chat.branchNotFound'))
        }

        const branchId = `branch-${genId()}`
        const branchName = buildBranchName(normalized, Date.now())
        const baseCheckpointId = genId()
        const capture = await captureWorkspaceCheckpoint({
          sessionId,
          checkpointId: baseCheckpointId,
          label: branchName,
        })

        updateSession(sessionId, (current) => {
          const next = createBranchFromSource(current, sourceId, {
            id: branchId,
            name: branchName,
            currentWorkspace: {
              snapshot: capture.snapshot,
              checkpointId: capture.supported ? baseCheckpointId : null,
            },
          })
          return next ?? current
        })

        if (sourceId !== session.activeBranchId && isPresent(source.state)) {
          await restoreWorkspaceCheckpoint(sessionId, source.state.workspaceSnapshot)
        }

        bumpConversationVersion()
      })
    }
  )

  const switchSessionBranch = useMemoizedFn(
    async (branchId: string, options?: SessionBranchSwitchOptions): Promise<void> => {
      const restoreFiles = !!options?.restoreFiles
      await withWorkspaceMutationLock(async () => {
        const session = getActiveSession(stateRef.current)
        const sessionId = session.id
        if (branchId === session.activeBranchId) return
        assertSessionBranchMutationsAllowed(session)
        assertIdle(session)

        const target = findBranch(session, branchId)
        if (!isPresent(target) || !isPresent(target.state)) {
          throw new AppError('NOT_FOUND', readMessage(locale, 'chat.branchNotFound'))
        }

        // ① 捕获离开分支的多根快照，存进它的归档状态（下次切回时据此还原）。
        const leaveCheckpointId = genId()
        const leaveCapture = await captureWorkspaceCheckpoint({
          sessionId,
          checkpointId: leaveCheckpointId,
          label: `branch:${session.activeBranchId}`,
        })

        // ② 把对话状态切到目标分支（活动字段 ← 目标归档状态）。
        updateSession(sessionId, (current) => {
          const switched = switchToBranch(current, branchId, {
            snapshot: leaveCapture.snapshot,
            checkpointId: leaveCapture.supported ? leaveCheckpointId : null,
          })
          return switched ?? current
        })

        // ③ 可选：原地把各 git 仓库工作树还原到目标分支的多根快照。
        if (restoreFiles && !target.state.workspaceSnapshot.roots.isEmpty) {
          await restoreWorkspaceCheckpoint(sessionId, target.state.workspaceSnapshot)
        }
        bumpConversationVersion()
      })
  })

  const renameSessionBranch = useMemoizedFn((branchId: string, name: string): void => {
    const session = getActiveSession(stateRef.current)
    assertSessionBranchMutationsAllowed(session)
    updateSession(session.id, (current) => renameBranch(current, branchId, name))
    bumpConversationVersion()
  })

  const deleteSessionBranch = useMemoizedFn(async (branchId: string): Promise<void> => {
    await withWorkspaceMutationLock(async () => {
      const session = getActiveSession(stateRef.current)
      const sessionId = session.id
      assertSessionBranchMutationsAllowed(session)
      if (branchId === session.activeBranchId) {
        throw new AppError('VALIDATION', readMessage(locale, 'chat.branchDeleteActive'))
      }
      const target = findBranch(session, branchId)
      if (!isPresent(target)) return
      if (branchHasChildren(session.branches, branchId)) {
        throw new AppError('VALIDATION', readMessage(locale, 'chat.branchDeleteHasChildren'))
      }

      const result = removeBranch(session, branchId)
      updateSession(sessionId, () => result.session)
      // 清理该分支所有多根影子 ref（分支 tip / headSnapshot / 各检查点）。
      if (!result.evicted.isEmpty) {
        void deleteWorkspaceCheckpoints(sessionId, result.evicted)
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
