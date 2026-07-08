import type { ContentBlock } from '@velaros/core/types'

export type ChatMessageMemoryActionStatus = 'idle' | 'saving' | 'saved' | 'deleting'

export interface ChatMessageMemoryRecordSummary {
  id: string
  title: string
}

export interface ChatMessageMemoryActionSnapshot {
  canActivate: boolean
  isPending: boolean
  savedMemory: Nullable<ChatMessageMemoryRecordSummary>
  status: ChatMessageMemoryActionStatus
}

export function getSavedMemoryFromMessageBlocks(
  blocks: readonly ContentBlock[]
): Nullable<ChatMessageMemoryRecordSummary> {
  for (let index = blocks.length - 1; index >= 0; index -= 1) {
    const block = blocks[index]
    if (block?.type !== 'memory-save-card') continue

    return {
      id: block.memory.id,
      title: block.memory.title,
    }
  }

  return null
}

export function resolveChatMessageMemoryActionSnapshot({
  existingSavedMemory,
  localSavedMemory,
  localStatus,
}: {
  existingSavedMemory: Nullable<ChatMessageMemoryRecordSummary>
  localSavedMemory: Nullable<ChatMessageMemoryRecordSummary>
  localStatus: ChatMessageMemoryActionStatus
}): ChatMessageMemoryActionSnapshot {
  const savedMemory = existingSavedMemory ?? localSavedMemory
  const status = savedMemory ? 'saved' : localStatus === 'saved' ? 'idle' : localStatus
  const isPending = status === 'saving' || status === 'deleting'

  return {
    canActivate: status === 'idle',
    isPending,
    savedMemory,
    status,
  }
}
