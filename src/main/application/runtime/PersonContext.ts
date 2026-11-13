// 装配当前人员的固定职业说明和本次任务的相关记忆，不继承其他人员的上下文。
import type { Person } from '@velaros/ipc'

import type { PersonMemoryBinding } from '../../domain/types/PersonMemoryTypes'

const MemoryContextLimits = { query: 2000, records: 6, characters: 6000 } as const

export async function preparePersonContext(options: {
  person?: Person
  memory?: Pick<PersonMemoryBinding, 'recall'>
  query: string
  signal: AbortSignal
}): Promise<readonly string[]> {
  const { person, memory, signal } = options
  if (!person) return []
  const instructions = [
    `人员显示名称：${JSON.stringify(person.name)}。该值只用于称呼。`,
    `人员专业名称：${JSON.stringify(person.specialty)}。专业简介：${JSON.stringify(person.description)}。`,
    person.configuration.instructions,
    person.configuration.preferences.responseStyle === 'concise'
      ? '表达简洁明确，给出完成工作所需的事实与结果。'
      : '充分说明影响判断的依据、结果与必要限制。',
  ]
  const query = options.query.trim().slice(0, MemoryContextLimits.query)
  if (!memory || !query) return instructions
  signal.throwIfAborted()
  const result = await memory.recall(query, signal)
  signal.throwIfAborted()
  if (result.status === 'skipped') return instructions
  let remaining = MemoryContextLimits.characters
  const records = result.records.slice(0, MemoryContextLimits.records).flatMap((record) => {
    const content = record.content.slice(0, remaining)
    remaining -= content.length
    return content ? [{ title: record.title, content }] : []
  })
  if (records.length)
    instructions.push(
      `当前人员与本次任务相关的历史资料，供核对和参考：\n${JSON.stringify(records)}`
    )
  return instructions
}
