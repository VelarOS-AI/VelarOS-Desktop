import type { VelarHookEvent } from '@velaros/ipc'
import type { ChatStreamNoticeEvent, StreamStatePayload } from '@velaros/ipc/protocol'

import { isNonBlankString, isPlainObject, isPresent, isString } from '@velaros-ai/velaros/core'
import { asRecord } from '@velaros-ai/velaros/core/utils/unknownJsonRecord'

/** Hook 查询使用固定窗口，避免一次读取放大事件账。 */
export function normalizeHookLimit(limit: unknown): number {
  if (!Number.isFinite(limit)) return 100
  return Math.min(1_000, Math.max(1, Math.floor(limit as number)))
}

/** Hook 过滤字段去除外围空白。 */
export function normalizeHookText(value: unknown): Nullable<string> {
  return isNonBlankString(value) ? value.trim() : null
}

/** 交付独立事件快照，避免订阅者或调用者改写事件账。 */
export function cloneHookEvent(event: VelarHookEvent): VelarHookEvent {
  return { ...event, payload: structuredClone(event.payload) }
}

/** hook 事件里字符串字段的统一上限：事件账是给人和脚本读的摘要，不是第二份转录。 */
const HookSummaryTextLimit = 200

/** 限制事件账中的文本摘要长度。 */
function truncateHookSummaryText(value: string): string {
  return value.length > HookSummaryTextLimit ? `${value.slice(0, HookSummaryTextLimit)}…` : value
}

/** 投影指定的公开字段，保留运行终态识别所需的数据。 */
function pickHookPayload(
  record: Record<string, unknown>,
  keys: readonly string[]
): Record<string, unknown> {
  const summary: Record<string, unknown> = {}
  for (const key of keys) {
    if (isPresent(record[key])) {
      summary[key] = isString(record[key]) ? truncateHookSummaryText(record[key]) : record[key]
    }
  }
  return summary
}

/**
 * 产品消息摘要：种类、卡片 id 与状态，正文只记长度。终态与阶段在执行状态那一路
 * （`execution.state`）里，SSE 订阅方靠它识别「跑完 / 出错 / 等用户」。
 */
export function summarizeHookNotice(event: ChatStreamNoticeEvent): Record<string, unknown> {
  const summary: Record<string, unknown> = { type: event.type, kind: event.kind }
  if (!isPlainObject(event.payload)) return summary
  const { id, status, phase, text } = event.payload
  if (isString(id)) summary.id = id
  if (isString(status)) summary.status = status
  if (isString(phase)) summary.phase = phase
  if (isString(text)) summary.textLength = text.length
  return summary
}

/** 执行状态摘要（phase/status/message 等节点信息）。 */
export function summarizeHookStatePayload(payload: StreamStatePayload): Record<string, unknown> {
  return pickHookPayload(asRecord(payload)!, ['kind', 'phase', 'status', 'executionId', 'message'])
}
