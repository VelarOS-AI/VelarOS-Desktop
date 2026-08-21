/**
 * 域：执行事件 → hook 事件账的**投影单源**（纯函数，零 IO）。
 *
 * 为什么单独成文件：同一份投影有两个消费者——Solo 执行协调器与外部引擎的流桥。两边各写一份
 * 必然漂移，而漂移的表现最刺眼：`stream` 的终态判定读的就是这里提到顶层的 `runtimeKind`，
 * 两份形状不一致就意味着「一种会话的流会自动收尾、另一种永远等到超时」。
 */
import type { AgentEvent, StreamExecutionGraphPayload, StreamStatePayload } from '@velaros-ai/agent/protocol'
import { isPlainObject, isPresent, isString } from '@velaros-ai/core'
import { asRecord } from '@velaros-ai/core/utils/unknownJsonRecord'

/** hook 事件里字符串字段的统一上限：事件账是给人和脚本读的摘要，不是第二份转录。 */
const HookSummaryTextLimit = 200

function truncateHookSummaryText(value: string): string {
  return value.length > HookSummaryTextLimit ? `${value.slice(0, HookSummaryTextLimit)}…` : value
}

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
