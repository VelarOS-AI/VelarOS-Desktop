import { isNonBlankString, isPlainObject, isPresent, isString } from '@velaros-ai/core'
import { asRecord } from '@velaros-ai/core/utils/unknownJsonRecord'
import type {
  AgentEvent,
  StreamExecutionGraphPayload,
  StreamStatePayload,
} from '@velaros-ai/agent/protocol'
import type { VelarHookEvent } from '@velaros/ipc'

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
 * agent 事件摘要。
 *
 * runtime 事件的判别信息（done/error/phase/awaiting-*）在 `payload.kind` 里，这里**提到顶层**
 * 成 `runtimeKind`——SSE 订阅方（velar-hooks stream / follow）就是靠它识别「跑完 / 出错 / 换
 * 阶段 / 等用户」等节点的，埋在嵌套里等于没有终态信号。
 */
export function summarizeHookAgentEvent(event: AgentEvent): Record<string, unknown> {
  const record = asRecord(event)!
  const summary: Record<string, unknown> = {
    type: record.type,
  }
  for (const key of ['toolCallId', 'toolName', 'categoryId', 'id', 'code', 'kind']) {
    if (isPresent(record[key])) summary[key] = record[key]
  }
  if (record.type === 'runtime' && isPlainObject(record.payload)) {
    const payload = record.payload
    if (isPresent(payload.kind)) summary.runtimeKind = payload.kind
    if (isPresent(payload.phase)) summary.phase = payload.phase
    if (isString(payload.message)) summary.message = truncateHookSummaryText(payload.message)
  }
  if (isString(record.text)) {
    summary.textLength = record.text.length
  }
  if (isString(record.message)) {
    summary.message = truncateHookSummaryText(record.message)
  }
  return summary
}

/** 执行状态摘要（phase/status/message 等节点信息）。 */
export function summarizeHookStatePayload(payload: StreamStatePayload): Record<string, unknown> {
  return pickHookPayload(asRecord(payload)!, ['kind', 'phase', 'status', 'executionId', 'message'])
}

/** 执行图调试摘要（任务/节点计数等）。 */
export function summarizeHookDebugPayload(
  payload: StreamExecutionGraphPayload
): Record<string, unknown> {
  return pickHookPayload(asRecord(payload)!, [
    'kind',
    'executionId',
    'currentTaskId',
    'activeTaskId',
    'taskCount',
    'nodeCount',
  ])
}
