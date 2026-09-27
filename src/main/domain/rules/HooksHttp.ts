import { createHash, timingSafeEqual } from 'node:crypto'

import type { VelarHookEvent, VelarHookEventKind } from '@velaros/ipc'

/** 只推送这几类"有意义的节点"事件；chat 持久化等噪声不推。 */
const StreamRelayEventKinds = new Set(['execution.agent', 'execution.state'])
/** 正文预览与思考随模型增量反复刷新，只刷新 idle 不逐条推；运行状态里的用量遥测同理。 */
const StreamNoiseNoticeKinds = new Set(['conversation-text', 'conversation-thinking'])
const StreamNoiseStateKinds = new Set(['usage-telemetry', 'context-usage-estimate'])

/**
 * 定长比较：两边各自 SHA-256 后再 timingSafeEqual。
 * 直接用 `===` 比字符串是逐字节短路的，长度差本身也会泄漏；先摘要成定长再比可以把这两条一起堵掉。
 */
export function matchesHookSecret(candidate: string, expected: string): boolean {
  const left = createHash('sha256').update(candidate, 'utf8').digest()
  const right = createHash('sha256').update(expected, 'utf8').digest()
  return timingSafeEqual(left, right)
}

/** 有限数值查询字段；省略和非法数值交给事件账使用默认值。 */
export function parseHookNumber(value: Nullable<string>): number | undefined {
  if (!value) return undefined
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : undefined
}

/** 事件类别按逗号分隔，事件账负责按类别匹配。 */
export function parseHookKinds(value: Nullable<string>): VelarHookEventKind[] | undefined {
  const kinds = value
    ?.split(',')
    .map((item) => item.trim())
    .filter(Boolean)
  return kinds?.length ? (kinds as VelarHookEventKind[]) : undefined
}

/** 实时流投影保留命令与执行节点，高频预览与遥测只参与活跃时间统计。 */
export function shouldRelayHookEvent(event: VelarHookEvent): boolean {
  if (event.kind.startsWith('command.')) return true
  if (!StreamRelayEventKinds.has(event.kind)) return false
  const payload = event.payload ?? {}
  return event.kind === 'execution.agent'
    ? !StreamNoiseNoticeKinds.has(String(payload.kind))
    : !StreamNoiseStateKinds.has(String(payload.kind))
}
