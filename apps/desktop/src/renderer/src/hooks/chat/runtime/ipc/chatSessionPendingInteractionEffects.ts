import type {
  ExecutionPendingInteractionKind,
  ExecutionPendingInteractionSnapshot,
} from '@velaros-ai/agent/protocol'
import { Log,toNullable } from '@velaros-ai/core'
import { Result } from '@velaros-ai/core/result'

import {
  applyRestoredPendingInteraction,
  clearRestoredPendingInteraction,
  sessionNeedsPendingInteractionReconcile,
} from '@utils/chat/chatSessionPendingInteraction.utils'
import { rendererIpc } from '@/ipc'

import type { ChatSession } from '../models/chatTypes'

const NoEngineSessions: ReadonlySet<string> = new Set()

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
  session: ChatSession,
  engineMemberSessionIds: ReadonlySet<string> = NoEngineSessions
): Promise<ChatSession> {
  const persistedInteraction = sessionNeedsPendingInteractionReconcile(session)
  // WAL 可能已落审批、renderer 确认帧却尚未发出就崩溃。引擎空间在恢复时主动查一次；
  // renderer 只用同一份 folder 绑定决定“要不要查”，执行体判定仍由主进程 folders.json 权威完成。
  // space 可能是旧值或未知扩展值，绝不能参与执行体分流，也不应让水合流程因查表抛错。
  const shouldProbeEngineWal = engineMemberSessionIds.has(session.id)
  if (!persistedInteraction && !shouldProbeEngineWal) return session

  const kind: ExecutionPendingInteractionKind =
    persistedInteraction && session.runtime.status === 'awaiting-input'
      ? 'input'
      : 'confirmation'
  const interaction = await readPendingInteractionFromMain(session.id, kind)

  return interaction
    ? applyRestoredPendingInteraction(session, interaction)
    : clearRestoredPendingInteraction(session)
}

export async function reconcileSessionsPendingInteractionWithMain(
  sessions: ChatSession[],
  engineMemberSessionIds: ReadonlySet<string> = NoEngineSessions
): Promise<ChatSession[]> {
  return Promise.all(
    sessions.map((session) =>
      reconcileSessionPendingInteractionWithMain(session, engineMemberSessionIds)
    )
  )
}
