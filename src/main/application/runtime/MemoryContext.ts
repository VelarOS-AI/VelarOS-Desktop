// 本轮的有限记忆预取。检索超时让主任务继续，取消仍终止装配。
import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { TimerScope } from '@velaros-ai/velaros/core/utils/TimerScope'

import type { MemoryBinding } from '../../domain/types/MemoryTypes'

const MemoryContextLimits = {
  query: 600,
  records: 6,
  characters: 6000,
  title: 100,
  timeoutMs: 750,
} as const
const log = Log.tag('MemoryContext')

export async function prepareMemoryContext(
  memory: Pick<MemoryBinding, 'recall'> | undefined,
  task: string,
  signal: AbortSignal
): Promise<Nullable<string>> {
  const query = task.trim().slice(0, MemoryContextLimits.query)
  if (!memory || !query) return null
  signal.throwIfAborted()
  const timers = new TimerScope({ name: 'MemoryContext' })
  try {
    const result = await timers.withTimeout(
      MemoryContextLimits.timeoutMs,
      (recallSignal) => memory.recall(query, recallSignal),
      { signal }
    )
    signal.throwIfAborted()
    if (result.status === 'skipped') return null
    let remaining = MemoryContextLimits.characters
    const records = result.records.slice(0, MemoryContextLimits.records).flatMap((record) => {
      const content = record.content.slice(0, remaining)
      remaining -= content.length
      return content ? [{ title: record.title.slice(0, MemoryContextLimits.title), content }] : []
    })
    return records.length ? JSON.stringify(records) : null
  } catch (error) {
    signal.throwIfAborted()
    log.warn('本轮记忆预取跳过', { code: AppError.from(error, 'UNKNOWN').code })
    return null
  } finally {
    timers.dispose()
  }
}
