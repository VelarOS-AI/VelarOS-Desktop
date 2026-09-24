import type {
  ExecutionPendingInteractionKind,
  ExecutionPendingInteractionSnapshot,
} from '@velaros/ipc/protocol'
import { Log,toNullable } from '@velaros-ai/core'
import { Result } from '@velaros-ai/core/result'

import {
  applyRestoredPendingInteraction,
  clearRestoredPendingInteraction,
  sessionNeedsPendingInteractionReconcile,
} from '@utils/chat/chatSessionPendingInteraction.utils'
import { rendererIpc } from '@/ipc'

import type { ChatSession } from '../models/chatTypes'

async function readPendingInteractionFromMain(
  sessionId: string,
  kind: ExecutionPendingInteractionKind
): Promise<Nullable<ExecutionPendingInteractionSnapshot>> {
  try {
    const result = Result.unwrap(
      await rendererIpc.chat.hasPendingExecutionInteraction({ sessionId, kind })
    )
    return result.available ? toNullable(result.interaction) : null
  } catch (error) {
    Log.tag('chat-persistence').warn('查询主进程等待交互状态失败，按不可用处理', { error, sessionId, kind })
    return null
  }
}

// member=session：会话即工作区，直接对该成员会话对账等待交互态。
export async function reconcileSessionPendingInteractionWithMain(
  session: ChatSession
): Promise<ChatSession> {
  const persistedInteraction = sessionNeedsPendingInteractionReconcile(session)
  if (!persistedInteraction) return session

  const kind: ExecutionPendingInteractionKind =
    session.runtime.status === 'awaiting-input' ? 'input' : 'confirmation'
  const interaction = await readPendingInteractionFromMain(session.id, kind)

  return interaction
    ? applyRestoredPendingInteraction(session, interaction)
    : clearRestoredPendingInteraction(session)
}

export async function reconcileSessionsPendingInteractionWithMain(
  sessions: ChatSession[]
): Promise<ChatSession[]> {
  return Promise.all(sessions.map((session) => reconcileSessionPendingInteractionWithMain(session)))
}
