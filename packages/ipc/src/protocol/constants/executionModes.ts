import { isString } from '@velaros-ai/core'

import type { ExecutionModeId } from '../types'

/** 执行模式的固定顺序；归一化后的列表按它排列，便于比较与持久化。 */
export const ExecutionModeOrder: readonly ExecutionModeId[] = ['goal', 'plan']

export function isExecutionModeId(value: unknown): value is ExecutionModeId {
  return isString(value) && (ExecutionModeOrder as readonly string[]).includes(value)
}

/** 丢掉未知值与重复项，并按固定顺序排列。 */
export function normalizeExecutionModes(values: readonly unknown[] = []): ExecutionModeId[] {
  const selected = new Set(values.filter(isExecutionModeId))
  return ExecutionModeOrder.filter((id) => selected.has(id))
}

export function isExecutionModeActive(
  id: ExecutionModeId,
  modes: readonly ExecutionModeId[] = []
): boolean {
  return modes.includes(id)
}
