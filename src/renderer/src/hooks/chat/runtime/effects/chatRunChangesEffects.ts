import { Log, unique } from '@velaros-ai/core'

import { getChatState, updateChatSession } from '@hooks/chat/runtime/models/chatStore'
import type { ConversationCheckpoint } from '@hooks/chat/runtime/models/chatTypes'
import type { RewindFileOutcome } from '@/utils/chat/chatHistoryRewind.utils'
import { planRewindFileRestore } from '@/utils/chat/chatRewindFilePlan.utils'

import {
  applyRunChangesCaptureErrorToSession,
  applyRunChangesCaptureToSession,
  resolvePendingRunChangesCheckpoint,
} from '../../state/session/chatProjectCheckpointDiff.pure'

import {
  captureProjectRunChanges,
  restoreProjectCheckpoint,
  restoreProjectCheckpointPaths,
} from './chatExecutionCheckpointEffects'

const log = Log.tag('chat-run-changes')

/**
 * 一轮收尾：采下这一轮 Agent 的改动写回会话（主进程采完即关掉这一轮的归属账本）。检查点已经采过、
 * 不在了时什么都不做。调用方持工作区锁：采集要排在下一轮开跑前的检查点之前。
 */
export async function finalizeRunChanges(sessionId: string, checkpointId: string): Promise<void> {
  const checkpoint = getChatState()
    .sessions.find((session) => session.id === sessionId)
    ?.checkpoints.checkpoints.find((entry) => entry.id === checkpointId)
  if (checkpoint?.runChanges?.status !== 'pending') return

  try {
    const capture = await captureProjectRunChanges({
      sessionId,
      checkpointId,
      before: checkpoint.workspaceSnapshot,
    })
    updateChatSession(sessionId, (session) =>
      applyRunChangesCaptureToSession(session, checkpointId, capture, Date.now())
    )
  } catch (error) {
    log.warn('capture run changes failed', { sessionId, checkpointId, error: String(error) })
    updateChatSession(sessionId, (session) =>
      applyRunChangesCaptureErrorToSession(session, checkpointId, String(error), Date.now())
    )
  }
}

/**
 * 这个会话最新一轮若还等着收尾采集（采集失败、应用中途重启），现在补采：下一轮开账前、回溯前各调一次。
 * 调用方持工作区锁。
 */
export async function finalizePendingRunChanges(sessionId: string): Promise<void> {
  const session = getChatState().sessions.find((entry) => entry.id === sessionId)
  const checkpoint = session ? resolvePendingRunChangesCheckpoint(session) : null
  if (checkpoint) await finalizeRunChanges(sessionId, checkpoint.id)
}

/**
 * 回溯时让文件跟着回：只撤回被移除各轮里 Agent 的改动（见 {@link planRewindFileRestore}）——AI 之外的
 * 改动原样保留，两边都改过的文件不回退、交回说明；被移除的轮次里有早于改动归属的旧检查点时照旧把
 * 整个项目根还原到 `restoreTarget`。最新一轮若还没收尾采集先补采：它的账本此刻还开着。
 *
 * 返回实际结果而不抛错（失败也要能如实写进回溯说明）。调用方持工作区锁。
 */
export async function restoreRewoundRunChanges(input: {
  sessionId: string
  /** 被移除各轮开跑前的检查点（时间线顺序）。 */
  removedRounds: readonly ConversationCheckpoint[]
  /** 回溯到的那一轮开跑前的检查点：整根还原时还原到它。 */
  restoreTarget: ConversationCheckpoint
}): Promise<RewindFileOutcome> {
  const { sessionId } = input
  await finalizePendingRunChanges(sessionId)
  // 补采写回了会话：按 id 重新取这几轮最新的样子。
  const removedIds = new Set(input.removedRounds.map((checkpoint) => checkpoint.id))
  const latestCheckpoints = getChatState().sessions.find((session) => session.id === sessionId)
    ?.checkpoints.checkpoints
  const rounds = (latestCheckpoints ?? input.removedRounds).filter((checkpoint) =>
    removedIds.has(checkpoint.id)
  )

  const plan = planRewindFileRestore(rounds)
  if (plan.kind === 'checkpoint') {
    const restored = await restoreProjectCheckpoint(
      sessionId,
      input.restoreTarget.workspaceSnapshot
    )
    return { attempted: true, ...restored, scope: 'checkpoint', keptPaths: [] }
  }

  const result = await restoreProjectCheckpointPaths(sessionId, plan.restores)
  const failedRoots = unique(result.failedRoots.map((failure) => failure.root))
  const restoredRoots = new Set(plan.restores.map((item) => item.root))
  for (const root of failedRoots) restoredRoots.delete(root)
  return {
    attempted: true,
    restoredRootCount: restoredRoots.size,
    failedRoots,
    scope: 'agent-changes',
    keptPaths: unique([...plan.kept, ...result.changedSince].map((item) => item.path)),
  }
}
