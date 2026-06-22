import { AppError } from '@velaros/core/error'
import type { AppLocale } from '@velaros/core/types'

import { useMemoizedFn } from '@hooks/ahooks'
import {
  captureWorkspaceCheckpoint,
  deleteWorkspaceCheckpoints,
  restoreWorkspaceCheckpoint,
} from '@hooks/chat/runtime/effects/chatExecutionCheckpointEffects'
import { isChatStreamActive } from '@hooks/chat/runtime/models/chatStreamingStore'
import type {
  ChatSession,
  ChatState,
  ConversationCheckpoint,
} from '@hooks/chat/runtime/models/chatTypes'
import { readMessage } from '@/i18n'
import { resolveHistoryCheckpointTravelOptions } from '@/utils/chat/chatBranchControl.utils'

import {
  genId,
  getActiveSession,
  updateSessionWorkspaceContextProjection,
} from '../../../state/session/chatSessionState'
import type { HeadWorkspaceCapture } from '../../../state/session/chatSessionTimeTravel.pure'
import {
  resolveCheckpointReplyCompletionTarget,
  restoreSessionToCheckpoint,
  restoreSessionToHead,
} from '../../../state/session/chatSessionTimeTravel.pure'
import {
  findCheckpoint,
  stepBack,
  stepForward,
} from '../../../state/session/conversationCheckpoints.pure'
import type { WithWorkspaceMutationLock } from '../workspaceMutationLock'

export interface CheckpointTravelOptions {
  /** 是否同时还原工作区文件（false 时仅对话时间旅行，不动文件）。默认 false。 */
  restoreFiles?: boolean
}

export interface UseChatExecutionCheckpointTravelParams {
  locale: AppLocale
  stateRef: { current: ChatState }
  bumpConversationVersion: () => void
  updateSession: (sessionId: string, updater: (session: ChatSession) => ChatSession) => void
  withWorkspaceMutationLock: WithWorkspaceMutationLock
}

export interface UseChatExecutionCheckpointTravelReturn {
  travelToCheckpoint: (checkpointId: string, options?: CheckpointTravelOptions) => Promise<void>
  travelStepBack: (options?: CheckpointTravelOptions) => Promise<void>
  travelStepForward: (options?: CheckpointTravelOptions) => Promise<void>
  travelToHead: (options?: CheckpointTravelOptions) => Promise<void>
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

export function useChatExecutionCheckpointTravel({
  locale,
  stateRef,
  bumpConversationVersion,
  updateSession,
  withWorkspaceMutationLock,
}: UseChatExecutionCheckpointTravelParams): UseChatExecutionCheckpointTravelReturn {
  const applyTravel = useMemoizedFn(
    async (target: Nullable<ConversationCheckpoint>, restoreFiles: boolean): Promise<void> => {
      await withWorkspaceMutationLock(async () => {
        const session = getActiveSession(stateRef.current)
        const sessionId = session.id
        const workspaceContextId = session.activeWorkspaceContextId

        if (hasActiveRun(session, isChatStreamActive(session.id, session.activeWorkspaceContextId))) {
          throw new AppError('VALIDATION', readMessage(locale, 'chat.rewindWhileActive'))
        }

        // 首次进入时间旅行：先快照当前（头部）多根工作区，便于之后回到头部原地复原文件。
        const beginningTravel = !isPresent(session.headSnapshot)
        let headWorkspace: HeadWorkspaceCapture = { snapshot: { roots: [] }, checkpointId: null }
        if (restoreFiles && beginningTravel && isPresent(target) && !target.workspaceSnapshot.roots.isEmpty) {
          const headCheckpointId = genId()
          const capture = await captureWorkspaceCheckpoint({
            sessionId,
            checkpointId: headCheckpointId,
            label: readMessage(locale, 'chat.checkpointHeadLabel'),
            rootPath: session.projectRef,
          })
          if (!capture.supported) {
            throw new AppError('PLATFORM', readMessage(locale, 'chat.checkpointHeadCaptureFailed'))
          }
          headWorkspace = {
            snapshot: capture.snapshot,
            checkpointId: headCheckpointId,
          }
        }

        if (isPresent(target)) {
          const resolvedTarget = resolveCheckpointReplyCompletionTarget(session, target)
          if (restoreFiles && !target.workspaceSnapshot.roots.isEmpty) {
            await restoreWorkspaceCheckpoint(sessionId, target.workspaceSnapshot)
          }
          updateSession(sessionId, (current) =>
            updateSessionWorkspaceContextProjection(current, workspaceContextId, (contextSession) =>
              restoreSessionToCheckpoint(contextSession, resolvedTarget, headWorkspace)
            )
          )
          bumpConversationVersion()
          return
        }

        // 回到头部：仅当用户开启「还原工作区文件」且进入旅行时曾捕获过 head 文件快照时才还原磁盘。
        const head = session.headSnapshot
        const mustRestoreHeadFiles =
          restoreFiles && isPresent(head) && !head.workspaceSnapshot.roots.isEmpty
        if (mustRestoreHeadFiles) {
          await restoreWorkspaceCheckpoint(sessionId, head.workspaceSnapshot)
        }
        updateSession(sessionId, (current) =>
          updateSessionWorkspaceContextProjection(current, workspaceContextId, (contextSession) =>
            restoreSessionToHead(contextSession)
          )
        )
        if (isPresent(head?.workspaceCheckpointId)) {
          void deleteWorkspaceCheckpoints(sessionId, [
            { checkpointId: head.workspaceCheckpointId, snapshot: head.workspaceSnapshot },
          ])
        }
        bumpConversationVersion()
      })
    }
  )

  const travelToCheckpoint = useMemoizedFn(
    async (checkpointId: string, options?: CheckpointTravelOptions): Promise<void> => {
      const session = getActiveSession(stateRef.current)
      const target = findCheckpoint(session.checkpoints, checkpointId)
      if (!isPresent(target)) {
        throw new AppError('NOT_FOUND', readMessage(locale, 'chat.rewindMessageNotFound'))
      }
      await applyTravel(
        target,
        resolveHistoryCheckpointTravelOptions(session, options).restoreFiles
      )
    }
  )

  const travelStepBack = useMemoizedFn(async (options?: CheckpointTravelOptions): Promise<void> => {
    const session = getActiveSession(stateRef.current)
    const result = stepBack(session.checkpoints)
    if (!isPresent(result)) return
    await applyTravel(
      result.target,
      resolveHistoryCheckpointTravelOptions(session, options).restoreFiles
    )
  })

  const travelStepForward = useMemoizedFn(
    async (options?: CheckpointTravelOptions): Promise<void> => {
      const session = getActiveSession(stateRef.current)
      const result = stepForward(session.checkpoints)
      if (!isPresent(result)) return
      await applyTravel(
        result.target,
        resolveHistoryCheckpointTravelOptions(session, options).restoreFiles
      )
    }
  )

  const travelToHead = useMemoizedFn(async (options?: CheckpointTravelOptions): Promise<void> => {
    const session = getActiveSession(stateRef.current)
    if (!isPresent(session.headSnapshot)) return
    await applyTravel(
      null,
      resolveHistoryCheckpointTravelOptions(session, options).restoreFiles
    )
  })

  return { travelToCheckpoint, travelStepBack, travelStepForward, travelToHead }
}
