import type { ToolCategoryId } from '../types'

import { SubAgentTypeIdValues } from './typedFieldAsserts'

const SubAgentTypeIds = SubAgentTypeIdValues
type SubAgentTypeId = (typeof SubAgentTypeIds)[number]

const DefaultMaxConcurrentSubAgents = 4
const DefaultMaxSubAgentsPerExecution = 32

/**
 * 子 Agent 软上限：单个子 Agent 运行超过此时长后，不硬杀，而是被注入一条收尾提醒
 * （要求立即停止调用工具、汇报进展/卡点/下一步并结束），带着当前进展返回父 Agent，
 * 由父 Agent 看一眼再决定是否续派或接手。中断权交给父线程，人类只控制父。
 */
const DefaultSubAgentSoftDeadlineMs = 20 * 60_000

/**
 * 整次执行墙钟硬兜底：主 Agent + 所有子 Agent 共享这一个总时长，超时整体中断。
 * 用于防止彻底跑飞/死循环（兜「慢挂」：某一步卡很久）。
 */
const DefaultExecutionWallClockDeadlineMs = 4 * 60 * 60_000
const GoalExecutionWallClockDeadlineMs = 24 * 60 * 60_000

/**
 * 隐藏步数熔断（**不进** `config`/`UI`/`prompt`，纯内部安全兜底）。当前默认设为
 * 高上限而非无限；复杂任务主要由模型自主收手、用户/系统中断和墙钟兜底控制，但异常续轮
 * 不能跑到不可达的轮次。
 *
 * 触发为软收尾：到软上限（硬上限 - `AgentTurnCapWindDownMargin`）注入一条收尾提醒让模型
 * 立即停手、汇报进展；之后最多再放行 `margin` 轮工具调用即强制收尾。`solo` 直接结束本次执行；
 * 子 `Agent` 带当前进展返回父 `Agent`。
 */
const SoloLoopMaxTurnsHardCap = 150
const SubAgentMaxTurnsHardCap = 80
const AgentTurnCapWindDownMargin = 2

/**
 * 派发进展记账（编排级"无进展熔断"，治"改→不够→查→反复横跳"的语义活锁）。
 *
 * 与墙钟/步数兜底互补：那两者兜的是单个 Agent 跑飞，这里兜的是**父 Agent 反复派发
 * 却不收敛**。两道闸：
 * - 硬拦截：同一 (类型 + 归一化 prompt) 第 N 次派发直接拒跑（纯冗余重复，零收益），
 *   退回引导让父 Agent 自行接手，且不消耗派发名额。
 * - 软提醒：同一目标往返超过阈值（且出现过 ≥2 种类型，典型 explore↔edit 横跳）时，
 *   仍放行本次，但在返回结果里追加一条"该目标已多次往返、请综合现有信息收口"的提醒。
 */
const SubAgentMaxIdenticalDispatches = 3
const SubAgentMaxRoundsPerTarget = 4

/**
 * 跨派发"发现复用"（治"无黑板 → 重新探索从零重付成本"）。
 *
 * 每个子 Agent 完成后，把其摘要作为"已知发现"按执行留存；后续同一执行内派发时，
 * 把最近若干条发现注入子 Agent 指令前缀，让被重新派发的 explore/edit 直接看到先前学到的东西，
 * 避免每轮从零重探。容量受限以免反向撑爆上下文。
 */
const SubAgentFindingsMaxRecords = 8
const SubAgentFindingsMaxCharsEach = 480

const SubAgentBlockedToolCategories = [] as const satisfies readonly ToolCategoryId[]
const SubAgentBlockedToolNames = [
  'dispatch_agent',
  'run_agent_workflow',
  'create_goal',
  'update_goal',
  'update_plan',
  'workspace_add_root',
  'request_confirmation',
  'show_user_action_cards',
  'read_background_job_output',
  'wait_background_jobs',
  'cancel_background_job',
] as const
const SubAgentBlockedToolNameSet: ReadonlySet<string> = new Set(SubAgentBlockedToolNames)

function isSubAgentBlockedToolName(toolName: string): boolean {
  return SubAgentBlockedToolNameSet.has(toolName)
}

const SubAgentToolCategoriesByType: Record<SubAgentTypeId, readonly ToolCategoryId[]> = {
  explore: ['workspace-inspect', 'web', 'code-intelligence', 'general'],
  edit: ['workspace-inspect', 'workspace-edit', 'workspace-execute', 'code-intelligence', 'general'],
  verify: ['workspace-inspect', 'workspace-execute', 'general'],
  general: ['general', 'web', 'workspace-inspect'],
  browser: ['browser', 'web', 'general'],
  shell: ['workspace-inspect', 'workspace-execute', 'general'],
  review: ['workspace-inspect', 'code-intelligence', 'general'],
  ci: ['workspace-inspect', 'web', 'general'],
  experiment: ['workspace-inspect', 'workspace-edit', 'workspace-execute', 'code-intelligence', 'general'],
  office: ['office', 'general'],
  recipe: ['browser', 'general'],
  memory: ['memory', 'general'],
}

const SubAgentToolNamesByType: Partial<Record<SubAgentTypeId, readonly string[]>> = {
  office: [
    'tool_map',
    'tool_replace',
    'create_word_document',
    'create_spreadsheet',
    'create_presentation',
    'convert_word_to_pdf',
    'convert_pdf_to_word',
    'create_latex_pdf',
    'edit_pdf_document',
    'preview_office_document',
    'convert_document_to_markdown',
  ],
  recipe: [
    'tool_map',
    'tool_replace',
    'enter_browser_site',
    'get_browser_site_context',
    'get_browser_workspace_manifest',
    'browser_get_page_state',
    'browser_inspect_page',
    'browser_act',
    'browser_files',
    'browser_recipe',
  ],
  memory: [
    'tool_map',
    'tool_replace',
    'search_memories',
    'save_memory',
    'get_memory',
    'archive_memory',
  ],
}

export {
  AgentTurnCapWindDownMargin,
  DefaultExecutionWallClockDeadlineMs,
  DefaultMaxConcurrentSubAgents,
  DefaultMaxSubAgentsPerExecution,
  DefaultSubAgentSoftDeadlineMs,
  GoalExecutionWallClockDeadlineMs,
  isSubAgentBlockedToolName,
  SoloLoopMaxTurnsHardCap,
  SubAgentBlockedToolCategories,
  SubAgentBlockedToolNames,
  SubAgentFindingsMaxCharsEach,
  SubAgentFindingsMaxRecords,
  SubAgentMaxIdenticalDispatches,
  SubAgentMaxRoundsPerTarget,
  SubAgentMaxTurnsHardCap,
  SubAgentToolCategoriesByType,
  SubAgentToolNamesByType,
  SubAgentTypeIds,
}

export type {
  CustomAgentMarketCatalog,
  CustomAgentMarketEntry,
  CustomSubAgentDefinition,
  CustomSubAgentDescriptor,
  SubAgentSessionRecord,
  SubAgentSessionStatus,
  SubAgentTaskMode,
  SubAgentTaskRequest,
  SubAgentTaskResult,
  SubAgentTaskResultStatus,
  SubAgentToolScope,
  SubAgentUsage,
  SubAgentWindDownReason,
  SubAgentWorkerOutcome,
} from '../types/subAgentTask'
export type { SubAgentTypeId } from './typedFieldAsserts'
export { assertSubAgentTypeId, isSubAgentTypeId, resolveSubAgentTypeId } from './typedFieldAsserts'
