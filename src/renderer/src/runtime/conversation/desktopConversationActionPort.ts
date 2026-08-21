import type { ActiveContextArtifact, SerializedMessage } from '@velaros-ai/agent/protocol'
import type { ConversationActionPort } from '@velaros-ai/ui/conversation'

import { handoffSuggestionResolvePort } from '@hooks/chat/runtime/hooks/useChat/handoffSuggestionResolvePort'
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
): NonNullable<Awaited<ReturnType<ConversationActionPort['getGoalLifecycle']>>['goal']> | null {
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
export const desktopConversationActionPort: ConversationActionPort = {
  getGoalLifecycle: async (sessionId) => {
    const result = await rendererIpc.chat.getGoalLifecycle({ sessionId })
    return result.ok
      ? { ok: true, goal: projectGoalArtifact(result.data.goal) }
      : { ok: false, goal: null }
  },
  updateGoalLifecycle: async (sessionId, action) => {
    const result = await rendererIpc.chat.updateGoalLifecycle({ sessionId, action })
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
  // 转交建议卡的结算：定向交给 useChatHandoffSuggestion（单注册者端口），
  // 不再经 window CustomEvent 广播——那条通道谁都能派发，且身份只靠卡 id 前缀。
  resolveHandoffSuggestion: (request) => {
    handoffSuggestionResolvePort.resolve(request)
  },
}
