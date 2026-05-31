import type { ToolCategoryId } from '../types'

const SubAgentTypeIds = ['explore', 'edit', 'verify', 'general', 'browser'] as const

type SubAgentTypeId = (typeof SubAgentTypeIds)[number]

const DefaultMaxConcurrentSubAgents = 4
const DefaultMaxSubAgentsPerExecution = 16

/**
 * 子 Agent 软上限：单个子 Agent 运行超过此时长后，不硬杀，而是被注入一条收尾提醒
 * （要求立即停止调用工具、汇报进展/卡点/下一步并结束），带着当前进展返回父 Agent，
 * 由父 Agent 看一眼再决定是否续派或接手。中断权交给父线程，人类只控制父。
 */
const DefaultSubAgentSoftDeadlineMs = 5 * 60_000

/**
 * 整次执行墙钟硬兜底：主 Agent + 所有子 Agent 共享这一个总时长，超时整体中断。
 * 用于防止彻底跑飞/死循环（兜「慢挂」：某一步卡很久）。
 */
const DefaultExecutionWallClockDeadlineMs = 20 * 60_000

/**
 * 隐藏步数熔断（**不进** config/UI/prompt，纯内部安全兜底；对齐 Cursor/Codex/Claude Code
 * 的内部上限做法）。与墙钟兜底互补——墙钟兜「慢挂」，步数兜「快转」：大量便宜轮次飞速
 * 烧 token 时，墙钟还没到就已失控。
 *
 * 触发为软收尾：到软上限（硬上限 - `AgentTurnCapWindDownMargin`）注入一条收尾提醒让模型
 * 立即停手、汇报进展；之后最多再放行 margin 轮工具调用即强制收尾。solo 直接结束本次执行；
 * 子 Agent 带当前进展返回父 Agent。
 */
const SoloLoopMaxTurnsHardCap = 150
const SubAgentMaxTurnsHardCap = 80
const AgentTurnCapWindDownMargin = 2

const SubAgentToolCategoriesByType: Record<SubAgentTypeId, readonly ToolCategoryId[]> = {
  explore: ['workspace-inspect', 'web', 'knowledge', 'code-intelligence', 'general'],
  edit: ['workspace-inspect', 'workspace-edit', 'workspace-execute', 'code-intelligence', 'general'],
  verify: ['workspace-inspect', 'workspace-execute', 'general'],
  general: ['general', 'web', 'knowledge', 'workspace-inspect'],
  browser: ['browser', 'web', 'general'],
}

function isSubAgentTypeId(value: unknown): value is SubAgentTypeId {
  return isString(value) && SubAgentTypeIds.includes(value as SubAgentTypeId)
}

function normalizeSubAgentTypeId(value: unknown, fallback: SubAgentTypeId = 'general'): SubAgentTypeId {
  return isSubAgentTypeId(value) ? value : fallback
}

export {
  AgentTurnCapWindDownMargin,
  DefaultExecutionWallClockDeadlineMs,
  DefaultMaxConcurrentSubAgents,
  DefaultMaxSubAgentsPerExecution,
  DefaultSubAgentSoftDeadlineMs,
  isSubAgentTypeId,
  normalizeSubAgentTypeId,
  SoloLoopMaxTurnsHardCap,
  SubAgentMaxTurnsHardCap,
  SubAgentToolCategoriesByType,
  SubAgentTypeIds,
}
export type { SubAgentTypeId }
