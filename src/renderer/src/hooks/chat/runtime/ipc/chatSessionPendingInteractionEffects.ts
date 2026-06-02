import { Result } from '@velaros/core/result'

import type { ExecutionPendingInteractionKind } from '@shared/types'
import { rendererIpc } from '@/ipc'

import type { ChatSession } from '../models/chatTypes'

import {
  clearRestoredPendingInteraction,
  sessionNeedsPendingInteractionReconcile,
} from '../../state/session/chatSessionPendingInteraction.pure'

async function isPendingInteractionAvailableOnMain(
  sessionId: string,
  kind: ExecutionPendingInteractionKind
): Promise<boolean> {
  try {
    const result = Result.unwrap(
      await rendererIpc.chat.hasPendingExecutionInteraction({ sessionId, kind })
    )
    return result.available
  } catch (error) {
    Log.tag('chat-persistence').warn('查询主进程等待交互状态失败，按不可用处理', { error, sessionId, kind })
    return false
  }
}

export async function reconcileSessionPendingInteractionWithMain(
  session: ChatSession
): Promise<ChatSession> {
  if (!sessionNeedsPendingInteractionReconcile(session)) {
    return session
  }

  const kind: ExecutionPendingInteractionKind =
    session.runtime.status === 'awaiting-input' ? 'input' : 'confirmation'
  const available = await isPendingInteractionAvailableOnMain(session.id, kind)

  return available ? session : clearRestoredPendingInteraction(session)
}

export async function reconcileSessionsPendingInteractionWithMain(
  sessions: ChatSession[]
): Promise<ChatSession[]> {
  return Promise.all(sessions.map((session) => reconcileSessionPendingInteractionWithMain(session)))
}
