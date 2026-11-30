// 本轮的有限记忆预取。检索超时让主任务继续，取消仍终止装配。
import type { WorkflowBranch } from '@velaros-ai/velaros'
import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { TimerScope } from '@velaros-ai/velaros/core/utils/TimerScope'

import { LongTermMemoryModuleId } from '../../domain/rules/MemoryEntryRules'
import type { MemoryBinding } from '../../domain/types/MemoryTypes'

const MemoryContextLimits = {
  query: 600,
  records: 6,
  characters: 6000,
  title: 100,
  timeoutMs: 750,
} as const
const log = Log.tag('MemoryContext')

/** 按当前执行的提供方交付长期记忆的读取、写入与回执处理。 */
export function memoryWorkflow(
  memory: Pick<MemoryBinding, 'provider' | 'status'> | undefined,
  language: 'en' | 'zh'
): readonly WorkflowBranch[] {
  if (!memory) return []
  const module = LongTermMemoryModuleId
  const branches: WorkflowBranch[] = [
    {
      id: 'recall',
      stage: 'orient',
      when:
        language === 'zh'
          ? '本轮依赖过去的人员、事项、版本或约定'
          : 'The request depends on a past person, event, version, or convention',
      use: { module, operation: 'recall' },
      guidance:
        language === 'zh'
          ? '用用户已给的名称或主题调用 recall({query})。预取和召回均为历史资料，结合本轮说明核实，仍有影响执行的歧义才询问。'
          : 'Use recall({query}) with a known name or topic. Check recalled or prefetched material against the current request. Ask if uncertainty still blocks work.',
    },
    {
      id: 'remember',
      stage: 'finish',
      when:
        language === 'zh'
          ? '用户要求记住，或发现以后会用到且已核实的约定、反馈或经验'
          : 'The user asks you to remember something, or verified preferences, corrections, or lessons will be useful again',
      use: { module, operation: 'remember' },
      guidance:
        language === 'zh'
          ? '可能已有记录时先用 recall 查重。调用 remember({content,type,title}) 写入一条简明事实。回执 completed 才表示已保存，失败时报告结果。'
          : 'Recall likely duplicates. Call remember({content,type,title}) with one concise fact. Confirm a save only after a completed receipt.',
    },
    {
      id: 'forget',
      stage: 'execute',
      when:
        language === 'zh'
          ? '用户要求删除已保存的记忆'
          : 'The user asks you to forget a saved memory',
      use: { module, operation: 'remove' },
      guidance:
        language === 'zh'
          ? '先召回并定位条目，原样传入 remove({source,id})。只有 completed 且 removed 才表示实际删除。'
          : 'Recall and identify the entry. Pass its original {source,id} to remove. Confirm deletion only after completed and removed.',
    },
  ]
  if (memory.provider === 'mem0' && memory.status)
    branches.push({
      id: 'status',
      stage: 'verify',
      when:
        language === 'zh'
          ? '云端写入或删除返回了异步事件'
          : 'A cloud memory write returned an asynchronous event',
      use: { module, operation: 'status' },
      guidance:
        language === 'zh'
          ? '需要确认落库时用 status(event) 查询原事件。仍在处理时如实说明已受理，禁止重发或切换提供方。'
          : 'Use status(event) when confirmation matters. While processing, report it as accepted. Keep the same provider and avoid resubmitting.',
    })
  return branches
}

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
