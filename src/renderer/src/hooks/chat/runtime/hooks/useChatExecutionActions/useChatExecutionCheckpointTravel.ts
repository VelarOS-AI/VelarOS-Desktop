import { AppError } from '@shared/error'
import type { AppLocale } from '@shared/types'
import { useMemoizedFn } from '@hooks/ahooks'
import {
  captureWorkspaceCheckpoint,
  deleteWorkspaceCheckpoints,
  restoreWorkspaceCheckpoint,
} from '@hooks/chat/runtime/effects/chatExecutionCheckpointEffects'
import type {
  ChatSession,
  ChatState,
  ConversationCheckpoint,
} from '@hooks/chat/runtime/models/chatTypes'
import { readMessage } from '@/i18n'

import { genId, getActiveSession } from '../../../state/session/chatSessionState'
import type { HeadWorkspaceCapture } from '../../../state/session/chatSessionTimeTravel.pure'
import {
  restoreSessionToCheckpoint,
  restoreSessionToHead,
} from '../../../state/session/chatSessionTimeTravel.pure'
import {
  findCheckpoint,
  stepBack,
  stepForward,
} from '../../../state/session/conversationCheckpoints.pure'

import type { WithWorkspaceMutationLock } from './workspaceMutationLock'

export interface CheckpointTravelOptions {
  /** 是否同时还原工作区文件（false 时仅对话时间旅行，不动文件）。默认 true。 */
  restoreFiles?: boolean
}

export interface UseChatExecutionCheckpointTravelParams {
  locale: AppLocale
  stateRef: { current: ChatState }
  streamingRef: { current: boolean }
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
  streamingRef,
  bumpConversationVersion,
  updateSession,
  withWorkspaceMutationLock,
}: UseChatExecutionCheckpointTravelParams): UseChatExecutionCheckpointTravelReturn {
  const applyTravel = useMemoizedFn(
    async (target: Nullable<ConversationCheckpoint>, restoreFiles: boolean): Promise<void> => {
      await withWorkspaceMutationLock(async () => {
        const session = getActiveSession(stateRef.current)
        const sessionId = session.id

        if (hasActiveRun(session, streamingRef.current)) {
          throw new AppError('VALIDATION', readMessage(locale, 'chat.rewindWhileActive'))
        }

        // 首次进入时间旅行：先快照当前（头部）工作区，便于之后回到头部复原文件。
        const beginningTravel = !isPresent(session.headSnapshot)
        let headWorkspace: HeadWorkspaceCapture = { ref: { kind: 'unsupported' }, checkpointId: null }
        if (restoreFiles && beginningTravel && isPresent(target)) {
          if (target.workspaceRef.kind === 'git') {
            const headCheckpointId = genId()
            const capture = await captureWorkspaceCheckpoint({
              sessionId,
              checkpointId: headCheckpointId,
              label: readMessage(locale, 'chat.checkpointHeadLabel'),
            })
            if (!capture.supported || capture.ref.kind !== 'git') {
              throw new AppError(
                'PLATFORM',
                readMessage(locale, 'chat.checkpointHeadCaptureFailed')
              )
            }
            headWorkspace = {
              ref: capture.ref,
              checkpointId: headCheckpointId,
            }
          }
        }

        if (isPresent(target)) {
          if (restoreFiles && target.workspaceRef.kind === 'git') {
            await restoreWorkspaceCheckpoint(sessionId, target.workspaceRef)
          }
          updateSession(sessionId, (current) =>
            restoreSessionToCheckpoint(current, target, headWorkspace)
          )
          bumpConversationVersion()
          return
        }

        // target 为 null：回到头部（前进越过最后一个检查点）。
        const head = session.headSnapshot
        // 若进入旅行时曾捕获过 head 文件快照，回到头部必须还原文件（不受 restoreFiles 开关影响）。
        const mustRestoreHeadFiles = isPresent(head) && head.workspaceRef.kind === 'git'
        if (mustRestoreHeadFiles) {
          await restoreWorkspaceCheckpoint(sessionId, head.workspaceRef)
        }
        updateSession(sessionId, (current) => restoreSessionToHead(current))
        if (isPresent(head?.workspaceCheckpointId)) {
          void deleteWorkspaceCheckpoints(sessionId, [
            { checkpointId: head.workspaceCheckpointId, ref: head.workspaceRef },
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
      await applyTravel(target, options?.restoreFiles ?? true)
    }
  )

  const travelStepBack = useMemoizedFn(async (options?: CheckpointTravelOptions): Promise<void> => {
    const session = getActiveSession(stateRef.current)
    const result = stepBack(session.checkpoints)
    if (!isPresent(result)) {
      return
    }
    await applyTravel(result.target, options?.restoreFiles ?? true)
  })

  const travelStepForward = useMemoizedFn(
    async (options?: CheckpointTravelOptions): Promise<void> => {
      const session = getActiveSession(stateRef.current)
      const result = stepForward(session.checkpoints)
      if (!isPresent(result)) {
        return
      }
      await applyTravel(result.target, options?.restoreFiles ?? true)
    }
  )

  const travelToHead = useMemoizedFn(async (options?: CheckpointTravelOptions): Promise<void> => {
    const session = getActiveSession(stateRef.current)
    if (!isPresent(session.headSnapshot)) {
      return
    }
    await applyTravel(null, options?.restoreFiles ?? true)
  })

  return { travelToCheckpoint, travelStepBack, travelStepForward, travelToHead }
}
