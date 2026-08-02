import {
  createToolTransportNamePlan,
  isCanonicalToolId,
  type ToolTransportNamePlan,
} from '@velaros-ai/agent'

/**
 * 为当前回合建立 provider 工具名计划。
 *
 * clean break 之前的历史工具名仍会以原名生成不可执行占位，维持消息配对；但它们不是当前
 * canonical identity，不能送进严格的 transport compiler。当前工具与新历史名则共用同一映射。
 */
function createTurnToolTransportNamePlan(
  visibleToolNames: readonly string[],
  historyToolNames: readonly string[] = []
): ToolTransportNamePlan {
  return createToolTransportNamePlan([
    ...visibleToolNames,
    ...historyToolNames.filter(isCanonicalToolId),
  ])
}

export { createTurnToolTransportNamePlan }
