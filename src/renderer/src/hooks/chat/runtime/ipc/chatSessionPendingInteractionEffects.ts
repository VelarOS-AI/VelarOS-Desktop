import type {
  ExecutionPendingInteractionKind,
  ExecutionPendingInteractionSnapshot,
} from '@velaros/ipc/protocol'

import { Log, toNullable } from '@velaros-ai/velaros/core'
import { Result } from '@velaros-ai/velaros/core/result'

import { rendererIpc } from '@/ipc'
import {
  applyRestoredPendingInteraction,
  clearRestoredPendingInteraction,
  expireStalePendingInteractions,
  sessionNeedsPendingInteractionReconcile,
} from '@/utils/chat/chatSessionPendingInteraction.utils'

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
    Log.tag('chat-persistence').warn('查询主进程等待交互状态失败，按不可用处理', {
      error,
      sessionId,
      kind,
    })
    return null
  }
}

/**
 * member=session：会话即工作区，直接对该成员会话对账等待交互态。主进程还在等的请求决定会话停在哪种等待；
 * 消息里主进程已经不在等的交互卡收成失效。
 */
export async function reconcileSessionPendingInteractionWithMain(
  session: ChatSession
): Promise<ChatSession> {
  if (!sessionNeedsPendingInteractionReconcile(session)) return session

  const [confirmation, input] = await Promise.all([
    readPendingInteractionFromMain(session.id, 'confirmation'),
    readPendingInteractionFromMain(session.id, 'input'),
  ])
  const pendingIds = new Set<string>()
  if (confirmation?.kind === 'confirmation') pendingIds.add(confirmation.confirmationId)
  if (input?.kind === 'input') pendingIds.add(input.requestId)
  const reconciled = expireStalePendingInteractions(session, pendingIds)
  const interaction = confirmation ?? input
  return interaction
    ? applyRestoredPendingInteraction(reconciled, interaction)
    : clearRestoredPendingInteraction(reconciled)
}

export async function reconcileSessionsPendingInteractionWithMain(
  sessions: ChatSession[]
): Promise<ChatSession[]> {
  return Promise.all(sessions.map((session) => reconcileSessionPendingInteractionWithMain(session)))
}
