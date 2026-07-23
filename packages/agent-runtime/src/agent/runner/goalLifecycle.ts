// 域：主 Agent 执行的**目标生命周期**（wall-clock deadline 判定 + 自主目标探测）。
// 逻辑与原 AgentRunner 内联实现逐字节一致，仅按域拆出为纯函数。
import { isTrue } from '@velaros/core'
import {
  DefaultExecutionWallClockDeadlineMs,
  GoalExecutionWallClockDeadlineMs,
} from '@velaros/core/constants/subAgent'
import type { AgentConfig } from '@velaros/core/types'
import { findCurrentGoalArtifact, getGoalLifecycleStatus } from '@velaros/core/utils/goalLifecycle'

import type { RunnerToolContext } from './host-ports'

/** 本次执行的墙钟上限：goal 模式用 24h 上限，否则默认 4h 上限。 */
export function resolveExecutionWallClockDeadlineMs(goalMode?: AgentConfig['goalMode']): number {
  return isTrue(goalMode) ? GoalExecutionWallClockDeadlineMs : DefaultExecutionWallClockDeadlineMs
}

/** 是否存在模型自主创建的活动目标（用于把普通执行的墙钟上限延长到 goal 上限）。 */
export async function hasActiveExecutionGoal(
  toolContext: Pick<RunnerToolContext, 'activeContext'>
): Promise<boolean> {
  const artifacts = await toolContext.activeContext.listActiveContextArtifacts({
    status: 'all',
    kinds: ['requirement'],
  })
  const goal = findCurrentGoalArtifact(artifacts)
  return !!goal && getGoalLifecycleStatus(goal) === 'active'
}
