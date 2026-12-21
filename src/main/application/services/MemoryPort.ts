import type { MemoryInput, MemoryWriteReceipt } from '@velaros/ipc'

import type { MemoryChangeReceipt, SessionMemoryPort } from '@velaros-ai/velaros'
import { AppError } from '@velaros-ai/velaros/core/error'

import type { MemoryBinding } from '../../domain/types/MemoryTypes'

/** 对话和人员管理页共用绑定与存储，模型使用 Platform 的统一记忆入口。 */
export function memoryPort(binding: MemoryBinding, sessionId: string): SessionMemoryPort {
  return {
    automatic: binding.automatic,
    explicitRecall: binding.provider === 'mem0',
    async recall(query, signal) {
      const result = await binding.recall(query, signal)
      if (result.status !== 'completed') throw new AppError('UNAVAILABLE', 'Memory recall failed.')
      return result.records.map(({ reference, content }) => ({ id: reference.id, text: content }))
    },
    async save({ text, id, requestId }, signal) {
      const input: MemoryInput = { content: text, origin: { sessionId } }
      const reference = id === undefined ? undefined : { source: binding.source, id }
      return writeReceipt(await binding.remember(input, signal, { reference, requestId }))
    },
    async remove(id, signal) {
      return writeReceipt(await binding.remove({ source: binding.source, id }, signal))
    },
  }
}

function writeReceipt(receipt: MemoryWriteReceipt): MemoryChangeReceipt {
  const statuses = {
    accepted: 'pending',
    processing: 'pending',
    completed: 'completed',
    failed: 'failed',
    unknown: 'unknown',
    'not-saved': 'failed',
  } as const
  return {
    status: statuses[receipt.status],
    id: receipt.references[0]?.id,
    removed: receipt.removed,
  }
}
