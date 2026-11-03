import { isString, Log } from '@velaros-ai/velaros/core'

const log = Log.tag('tool-result-serialization')

/**
 * 工具结果写进产品历史时的文本形式：主进程按它存储、去重与检索。
 *
 * 结果形状由 Platform 的执行摘要限定，这里不再裁剪；值无法序列化成 JSON 时写一段结构化说明，
 * 保证文本非空，结果不会被静默丢掉。
 */
export function serializeToolResult(result: unknown): string {
  try {
    const serialized = JSON.stringify(result)
    if (isString(serialized) && serialized !== 'null') return serialized
  } catch (error) {
    log.warn('工具结果无法序列化为 JSON，改存结构化说明', { error })
  }
  return JSON.stringify({ serializationError: true, valueType: typeof result })
}
