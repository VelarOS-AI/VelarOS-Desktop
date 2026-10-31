import type { ConversationScriptProjection } from './ConversationScript'
import type { ConversationTextProjection } from './ConversationText'
import type { ConversationThinkingProjection } from './ConversationThinking'

/**
 * 子 Agent 展示沿用可靠 notice 通道：父任务脚本里每次派发或续跑一个子任务，就是会话里的一个子 Agent
 * 线程（`workerThreads`），画成原来的子 Agent 卡，挂在派发它的那张脚本卡后面。
 */
export const ConversationAgentNotice = 'conversation-agent'

/** 线程状态，取子 Agent 卡认的那几种：等父任务回答问题是 awaiting_input，被取消或中断是 aborted。 */
export type ConversationAgentStatus =
  'running' | 'awaiting_input' | 'completed' | 'failed' | 'aborted'

export interface ConversationAgentProjection {
  /** 线程身份：`conversation:agent:${executionId}:${jobId}:${n}`，同一个线程的更新原位替换。 */
  id: string
  /** 子 Agent 的稳定身份，续跑时沿用；旧恢复日志可缺席。 */
  agentId?: string
  /** 派发或续跑它的那张脚本卡；对不上时为 null，界面按时间落位。 */
  anchorId: Nullable<string>
  /** 交代的任务（续跑时是这一段的说明），有界。 */
  task: string
  /** 选用的子任务配置名。 */
  profile: string
  /** 本次执行绑定的模型标识；旧记录缺席时不推测。 */
  model?: string
  phase?: 'researching' | 'executing' | 'synthesizing' | 'verifying' | 'requesting-model'
  status: ConversationAgentStatus
  /** 这一段最后的回答，有界；还没收束时为空。 */
  answer: string
  /** 没有完成时的原因。 */
  error: Nullable<string>
  /** 子会话持久追踪投影，复用主聊天的正文与脚本卡合同；旧恢复日志可以缺席。 */
  activity?: Array<
    | { kind: 'conversation-script'; payload: ConversationScriptProjection; timestamp?: number }
    | { kind: 'conversation-text'; payload: ConversationTextProjection; timestamp?: number }
    | { kind: 'conversation-thinking'; payload: ConversationThinkingProjection; timestamp?: number }
  >
  /** 主进程第一次看到它的时刻（毫秒）。 */
  startedAt: number
  /** 最近一次变化的时刻（毫秒）。 */
  updatedAt: number
}

/** 任务与回答的展示上限，与会话里存子 Agent 输出的上限一致。 */
export const ConversationAgentTextMaxChars = 8_000
