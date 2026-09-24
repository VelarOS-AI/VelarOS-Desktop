import { createHash, timingSafeEqual } from 'node:crypto'
import type { VelarHookEvent, VelarHookEventKind } from '@velaros/ipc'

/** 只推送这几类"有意义的节点"事件；chat 持久化、execution-graph 编排内部等噪声不推。 */
const StreamRelayEventKinds = new Set(['execution.agent', 'execution.state'])
/** execution.agent 里这些子类型是高频/低价值（token 增量、内部快照），只刷新 idle 不逐条推。 */
const StreamNoiseAgentEventTypes = new Set([
  'text-delta',
  'reasoning-delta',
  'turn-context',
  'assistant-raw',
  'worker-thread',
])
/** runtime 事件里这些 kind 是遥测/重连噪声，不推。 */
const StreamNoiseRuntimeKinds = new Set([
  'usage-telemetry',
  'context-usage-estimate',
  'reconnecting',
])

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

/** 实时流投影保留命令与执行节点，高频增量只参与活跃时间统计。 */
export function shouldRelayHookEvent(event: VelarHookEvent): boolean {
  if (event.kind.startsWith('command.')) return true
  if (!StreamRelayEventKinds.has(event.kind)) return false
  if (event.kind !== 'execution.agent') return true
  const payload = event.payload ?? {}
  const agentType = String(payload.type)
  return (
    !StreamNoiseAgentEventTypes.has(agentType) &&
    !(agentType === 'runtime' && StreamNoiseRuntimeKinds.has(String(payload.runtimeKind)))
  )
}
