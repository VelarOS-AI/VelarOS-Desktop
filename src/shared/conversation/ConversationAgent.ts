import {
  isArray,
  isFiniteNumber,
  isNonBlankString,
  isNull,
  isPlainObject,
  isString,
  isUndefined,
} from '@velaros-ai/velaros/core'

import {
  ConversationScriptNotice,
  type ConversationScriptProjection,
  isConversationScriptProjection,
} from './ConversationScript'
import {
  ConversationTextNotice,
  type ConversationTextProjection,
  isConversationTextProjection,
} from './ConversationText'
import {
  ConversationThinkingNotice,
  type ConversationThinkingProjection,
  isConversationThinkingProjection,
} from './ConversationThinking'

/**
 * 子 Agent 展示沿用可靠 notice 通道：父任务脚本里每次派发或续跑一个子任务，就是会话里的一个子 Agent
 * 线程（`workerThreads`），画成原来的子 Agent 卡，挂在派发它的那张脚本卡后面。
 */
export const ConversationAgentNotice = 'conversation-agent'

/** 线程状态，取子 Agent 卡认的那几种：等父任务回答问题是 awaiting_input，被取消或中断是 aborted。 */
export type ConversationAgentStatus =
  | 'running'
  | 'awaiting_input'
  | 'completed'
  | 'failed'
  | 'aborted'

export interface ConversationAgentProjection {
  /** 线程身份：`conversation:agent:${executionId}:${jobId}:${n}`，同一个线程的更新原位替换。 */
  id: string
  /** 子 Agent 的稳定身份，续跑时沿用。 */
  agentId: string
  /** 派发或续跑它的那张脚本卡；对不上时为 null，界面按时间落位。 */
  anchorId: Nullable<string>
  /** 本次派发或续跑指定的展示标题。 */
  title?: string
  /** 交代的任务（续跑时是这一段的说明），有界。 */
  task: string
  /** 选用的子任务配置名。 */
  profile: string
  /** 已绑定人员的姓名快照；匿名子任务不携带。 */
  personName?: string
  /** 本次执行绑定的模型标识；尚未解析时缺席。 */
  model?: string
  phase: 'researching' | 'executing' | 'synthesizing' | 'verifying' | 'requesting-model'
  status: ConversationAgentStatus
  /** 这一段最后的回答，有界；还没收束时为空。 */
  answer: string
  /** 没有完成时的原因。 */
  error: Nullable<string>
  /** 子会话持久追踪投影，复用主聊天的正文与脚本卡合同。 */
  activity: Array<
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

const AgentStatuses = ['running', 'awaiting_input', 'completed', 'failed', 'aborted']

/** 只接受形状完整、正文有界的子 Agent 线程投影。 */
export function isConversationAgentProjection(
  value: unknown
): value is ConversationAgentProjection {
  return (
    isPlainObject(value) &&
    isString(value.id) &&
    value.id.startsWith('conversation:agent:') &&
    isNonBlankString(value.agentId) &&
    (isNull(value.anchorId) || isString(value.anchorId)) &&
    (isUndefined(value.title) ||
      (isNonBlankString(value.title) && value.title.length <= ConversationAgentTextMaxChars)) &&
    isString(value.task) &&
    value.task.length <= ConversationAgentTextMaxChars &&
    isString(value.profile) &&
    (isUndefined(value.personName) || isNonBlankString(value.personName)) &&
    (isUndefined(value.model) || isString(value.model)) &&
    isString(value.phase) &&
    ['researching', 'executing', 'synthesizing', 'verifying', 'requesting-model'].includes(
      value.phase
    ) &&
    isString(value.status) &&
    AgentStatuses.includes(value.status) &&
    isString(value.answer) &&
    value.answer.length <= ConversationAgentTextMaxChars &&
    (isNull(value.error) || isString(value.error)) &&
    isFiniteNumber(value.startedAt) &&
    isFiniteNumber(value.updatedAt) &&
    isArray(value.activity) &&
    value.activity.every(
      (event) =>
        isPlainObject(event) &&
        (isUndefined(event.timestamp) ||
          (isFiniteNumber(event.timestamp) && event.timestamp >= 0)) &&
        ((event.kind === ConversationScriptNotice &&
          isConversationScriptProjection(event.payload)) ||
          (event.kind === ConversationTextNotice && isConversationTextProjection(event.payload)) ||
          (event.kind === ConversationThinkingNotice &&
            isConversationThinkingProjection(event.payload)))
    )
  )
}
