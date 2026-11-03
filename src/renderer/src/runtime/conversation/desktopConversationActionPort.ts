import type { ActiveContextArtifact, SerializedMessage } from '@velaros/ipc/protocol'

import { isNumber } from '@velaros-ai/velaros/core'
import type { ConversationActionPort } from '@velaros-ai/ui/conversation'

import { rendererIpc } from '@/ipc'

/** 目标继续引导：把引导文案包成一条 user SerializedMessage 投递给执行。 */
function buildGoalContinueGuidanceMessage(text: string): SerializedMessage {
  const timestamp = Date.now()
  return {
    messageId: `goal-dock-continue:${timestamp}`,
    timestamp,
    role: 'user',
    textBlocks: [text],
    toolCalls: [],
  }
}

function projectGoalArtifact(
  goal: Nullable<ActiveContextArtifact>
): Nullable<NonNullable<Awaited<ReturnType<ConversationActionPort['getGoalLifecycle']>>['goal']>> {
  if (!goal) return null

  return {
    id: goal.id,
    kind: goal.kind,
    scope: goal.scope === 'session' ? 'session' : 'workspace',
    status: goal.status,
    sessionId: goal.sessionId,
    workspaceRoot: goal.resourceId,
    title: goal.title,
    content: goal.content,
    sourceMessageId: goal.sourceMessageId,
    metadata: goal.metadata,
    createdAt: goal.createdAt,
    updatedAt: goal.updatedAt,
  }
}

/**
 * desktop 侧的会话动作端口实现：把 `ChatConversationPane` 的目标生命周期动作绑到 rendererIpc。
 * 只做 `Result` 拆封（`ok` + 领域 goal）；IPC 异常向上抛出，由 pane 的 try/catch 兜底刷新。
 */
const goalRevisions = new Map<string, number>()

export const desktopConversationActionPort: ConversationActionPort = {
  getGoalLifecycle: async (sessionId) => {
    const result = await rendererIpc.chat.getGoalLifecycle({ sessionId })
    if (result.ok) {
      const revision = result.data.goal?.metadata?.goalRevision
      if (goalRevisions.size >= 256 && !goalRevisions.has(sessionId))
        goalRevisions.delete(goalRevisions.keys().next().value!)
      goalRevisions.set(sessionId, isNumber(revision) ? revision : 0)
    }
    return result.ok
      ? { ok: true, goal: projectGoalArtifact(result.data.goal) }
      : { ok: false, goal: null }
  },
  updateGoalLifecycle: async (sessionId, action) => {
    const result = await rendererIpc.chat.updateGoalLifecycle({
      sessionId,
      action,
      baseRevision: goalRevisions.get(sessionId) ?? 0,
    })
    if (result.ok) {
      const revision = result.data.goal?.metadata?.goalRevision
      if (goalRevisions.size >= 256 && !goalRevisions.has(sessionId))
        goalRevisions.delete(goalRevisions.keys().next().value!)
      goalRevisions.set(sessionId, isNumber(revision) ? revision : 0)
    }
    return result.ok
      ? { ok: true, goal: projectGoalArtifact(result.data.goal) }
      : { ok: false, goal: null }
  },
  provideExecutionGuidance: async (sessionId, guidance) => {
    await rendererIpc.chat.provideExecutionGuidance({
      sessionId,
      message: buildGoalContinueGuidanceMessage(guidance),
    })
  },
  resolveHandoffSuggestion: () => undefined,
}
