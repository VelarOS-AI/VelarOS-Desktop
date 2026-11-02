import type { ProductConversationMessage } from './ProductConversation'

/** 同伴与父子通信复用引导消息语义；来源只影响署名，不另开任务。 */
export function createCommunicationMessage(input: {
  id: string
  text: string
  timestamp: number
  peerOrigin?: ProductConversationMessage['peerOrigin']
  runId?: string
  turnId?: string
}): ProductConversationMessage {
  return {
    id: input.id,
    role: 'user',
    conversationKind: 'run-guidance',
    peerOrigin: input.peerOrigin,
    runId: input.runId,
    turnId: input.turnId,
    blocks: [{ type: 'text', text: input.text }],
    guidanceStatus: 'sent',
    timestamp: input.timestamp,
  }
}
