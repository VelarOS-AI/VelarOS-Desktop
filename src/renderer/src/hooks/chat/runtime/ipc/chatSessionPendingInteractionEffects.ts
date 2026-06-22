import { Result } from '@velaros/core/result'
import type {
  ExecutionPendingInteractionKind,
  ExecutionPendingInteractionSnapshot,
} from '@velaros/core/types'

import {
  applyRestoredPendingInteraction,
  clearRestoredPendingInteraction,
  sessionNeedsPendingInteractionReconcile,
} from '@utils/chat/chatSessionPendingInteraction.utils'
import { rendererIpc } from '@/ipc'

import type { ChatSession } from '../models/chatTypes'
import {
  selectSessionWorkspaceContext,
  syncSessionActiveWorkspaceContext,
  updateSessionWorkspaceContextProjection,
} from '../../state/session/chatSessionPersistence'

async function readPendingInteractionFromMain(
  sessionId: string,
  kind: ExecutionPendingInteractionKind,
  workspaceContextId?: LooseOptional<string>
): Promise<Nullable<ExecutionPendingInteractionSnapshot>> {
  try {
    const result = Result.unwrap(
      await rendererIpc.chat.hasPendingExecutionInteraction({ sessionId, workspaceContextId, kind })
    )
    return result.available ? toNullable(result.interaction) : null
  } catch (error) {
    Log.tag('chat-persistence').warn('查询主进程等待交互状态失败，按不可用处理', { error, sessionId, kind })
    return null
  }
}

export async function reconcileSessionPendingInteractionWithMain(
  session: ChatSession
): Promise<ChatSession> {
  if (session.workspaceContexts.isEmpty) return session

  let next = syncSessionActiveWorkspaceContext(session)
  const workspaceContextIds = next.workspaceContexts.map((context) => context.id)
  for (const workspaceContextId of workspaceContextIds) {
    const projection = selectSessionWorkspaceContext(next, workspaceContextId)
    if (!sessionNeedsPendingInteractionReconcile(projection)) continue
    const reconciledProjection = await reconcilePendingInteractionProjectionWithMain(
      projection,
      workspaceContextId
    )
    next = updateSessionWorkspaceContextProjection(
      next,
      workspaceContextId,
      () => reconciledProjection
    )
  }

  return next
}

async function reconcilePendingInteractionProjectionWithMain(
  session: ChatSession,
  workspaceContextId?: LooseOptional<string>
): Promise<ChatSession> {
  if (!sessionNeedsPendingInteractionReconcile(session)) return session
  const kind: ExecutionPendingInteractionKind =
    session.runtime.status === 'awaiting-input' ? 'input' : 'confirmation'
  const interaction = await readPendingInteractionFromMain(session.id, kind, workspaceContextId)

  return interaction
    ? applyRestoredPendingInteraction(session, interaction)
    : clearRestoredPendingInteraction(session)
}

export async function reconcileSessionsPendingInteractionWithMain(
  sessions: ChatSession[]
): Promise<ChatSession[]> {
  return Promise.all(sessions.map((session) => reconcileSessionPendingInteractionWithMain(session)))
}
