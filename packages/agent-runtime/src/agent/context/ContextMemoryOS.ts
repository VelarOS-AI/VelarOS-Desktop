import type { ModelMessage } from 'ai'

import {
  DefaultContextMemoryZonePolicies,
  type ContextMemoryZoneId,
} from './ContextMemoryZones'
import {
  estimateBlockChars,
  estimateBlockTokens,
  type ContextMemoryBlock,
} from './ContextLedger'

export interface ContextMemoryRetrievalHandleInput {
  id: string
  summary: string
  estimatedChars?: number
}

export interface ClassifyContextMemoryInput {
  systemPrompt: string
  messages: ModelMessage[]
  toolSchemaChars?: Record<string, number>
  retrievalHandles?: ContextMemoryRetrievalHandleInput[]
}

export interface ClassifiedContextMemory {
  blocks: ContextMemoryBlock[]
}

function createBlock(
  id: string,
  zone: ContextMemoryZoneId,
  content: unknown,
  reclaim: ContextMemoryBlock['reclaim']
): ContextMemoryBlock {
  const chars = estimateBlockChars(content)
  return {
    id,
    zone,
    priority: DefaultContextMemoryZonePolicies[zone].priority,
    chars,
    estimatedTokens: estimateBlockTokens(chars),
    reclaim,
    content,
  }
}

function resolveMessageZone(message: ModelMessage): ContextMemoryZoneId {
  return message.role === 'tool' ? 'tool-payloads' : 'recent-turns'
}

function resolveMessageReclaim(message: ModelMessage): ContextMemoryBlock['reclaim'] {
  return message.role === 'tool' ? 'reference' : 'summarize'
}

export class ContextMemoryOS {
  public classify(input: ClassifyContextMemoryInput): ClassifiedContextMemory {
    const blocks: ContextMemoryBlock[] = [
      createBlock('system', 'kernel', input.systemPrompt, 'keep'),
    ]

    input.messages.forEach((message, index) => {
      blocks.push(
        createBlock(
          `message:${index}`,
          resolveMessageZone(message),
          message,
          resolveMessageReclaim(message)
        )
      )
    })

    Object.entries(input.toolSchemaChars ?? {}).forEach(([toolName, chars]) => {
      blocks.push({
        id: `tool-schema:${toolName}`,
        zone: 'tool-schemas',
        priority: DefaultContextMemoryZonePolicies['tool-schemas'].priority,
        chars: Math.max(0, chars),
        estimatedTokens: estimateBlockTokens(chars),
        reclaim: 'page-out',
        content: { toolName, chars },
      })
    })

    for (const handle of input.retrievalHandles ?? []) {
      const chars = handle.estimatedChars ?? estimateBlockChars(handle.summary)
      blocks.push({
        id: `retrieval:${handle.id}`,
        zone: 'retrieval-index',
        priority: DefaultContextMemoryZonePolicies['retrieval-index'].priority,
        chars: Math.max(0, chars),
        estimatedTokens: estimateBlockTokens(chars),
        reclaim: 'evict',
        content: handle,
      })
    }

    return { blocks }
  }
}
