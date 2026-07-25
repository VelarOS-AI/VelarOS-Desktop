import type { ConversationActionPort } from '@velaros-ai/conversation-ui'
import type { SerializedMessage } from '@velaros-ai/core/types'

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

/**
 * desktop 侧的会话动作端口实现：把 `ChatConversationPane` 的目标生命周期动作绑到 rendererIpc。
 * 只做 `Result` 拆封（`ok` + 领域 goal）；IPC 异常向上抛出，由 pane 的 try/catch 兜底刷新。
 */
export const desktopConversationActionPort: ConversationActionPort = {
  getGoalLifecycle: async (sessionId) => {
    const result = await rendererIpc.chat.getGoalLifecycle({ sessionId })
    return result.ok ? { ok: true, goal: result.data.goal } : { ok: false, goal: null }
  },
  updateGoalLifecycle: async (sessionId, action) => {
    const result = await rendererIpc.chat.updateGoalLifecycle({ sessionId, action })
    return result.ok ? { ok: true, goal: result.data.goal } : { ok: false, goal: null }
  },
  provideExecutionGuidance: async (sessionId, guidance) => {
    await rendererIpc.chat.provideExecutionGuidance({
      sessionId,
      message: buildGoalContinueGuidanceMessage(guidance),
    })
  },
}
