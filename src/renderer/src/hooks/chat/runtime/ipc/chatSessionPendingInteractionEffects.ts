import type {
  ExecutionPendingInteractionKind,
  ExecutionPendingInteractionSnapshot,
} from '@velaros/ipc/protocol'

import { toNullable } from '@velaros-ai/velaros/core'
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
  const result = Result.unwrap(
    await rendererIpc.chat.hasPendingExecutionInteraction({ sessionId, kind })
  )
  return result.available ? toNullable(result.interaction) : null
}

/**
 * member=session：会话即工作区，直接对该成员会话对账等待交互态。主进程还在等的请求决定会话停在哪种等待；
 * 消息里主进程已经不在等的交互卡收成失效。
 */
export async function reconcileSessionPendingInteractionWithMain(
  session: ChatSession,
  onError: (error: unknown) => void
): Promise<ChatSession> {
  if (!sessionNeedsPendingInteractionReconcile(session)) return session

  let confirmation: Nullable<ExecutionPendingInteractionSnapshot>
  let input: Nullable<ExecutionPendingInteractionSnapshot>
  try {
    ;[confirmation, input] = await Promise.all([
      readPendingInteractionFromMain(session.id, 'confirmation'),
      readPendingInteractionFromMain(session.id, 'input'),
    ])
  } catch (error) {
    // 查询失败并不证明请求已结束；完整保留卡片和等待态，交由调用方反馈错误。
    onError(error)
    return session
  }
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
  sessions: ChatSession[],
  onError: (error: unknown) => void
): Promise<ChatSession[]> {
  return Promise.all(
    sessions.map((session) => reconcileSessionPendingInteractionWithMain(session, onError))
  )
}
