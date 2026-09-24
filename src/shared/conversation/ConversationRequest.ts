import type { ActRequestSummary } from '@velaros-ai/velaros/contracts'

/** Desktop 调试面的封存请求信封；数据解释由 Platform 持有。 */
export const ConversationRequestNotice = 'conversation-request'
export interface ConversationRequestProjection {
  id: string
  turn: number
  repair: number
  summary: ActRequestSummary
}
