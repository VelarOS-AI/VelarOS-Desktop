import type { ActInvocationSummary } from '@velaros-ai/velaros/contracts'

/** 执行展示沿用可靠 notice 通道；唯一身份来自 Kernel 调用记录。 */
export const ConversationExecutionNotice = 'conversation-execution'
export interface ConversationExecutionProjection {
  id: string
  summary: ActInvocationSummary
}
