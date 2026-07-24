import type { FlaggedTaskSuggestion } from './flaggedTask'
import type { ScheduledTaskProposal } from './scheduledTask'

export type JsonObject = Record<string, unknown>

/**
 * 模型在对话中提议创建定时任务的可编辑确认卡区块。
 *
 * 由 `propose_scheduled_task` 工具结果经 notice 通道转成；渲染层用稳定表单控件
 * 渲染卡片，用户复核或修改后确认才真正创建任务。
 */
export interface ScheduledTaskProposalBlock {
  type: 'scheduled-task-proposal'
  proposal: ScheduledTaskProposal
}

/**
 * Agent 顺手发现沉淀成的建议任务卡区块。
 *
 * 由 `flag_task` 工具结果经 notice 通道转成；用户「采纳」后由主进程派
 * 无头 agent 执行，状态经 IPC 推送在卡片上翻转。
 */
export interface FlaggedTaskSuggestionBlock {
  type: 'flagged-task'
  suggestion: FlaggedTaskSuggestion
}

/** 当前会话可见历史的线性边界。 */
export interface SessionLineageContext {
  sessionId: string
  activeBranchId?: LooseOptional<string>
  visibleBranchIds?: string[]
  activeCheckpointId?: LooseOptional<string>
  cutoffTimestamp?: LooseOptional<number>
}

/**
 * 线性主线分支缺席时的规范兜底 id（timeline key 单源，P3-11）。
 *
 * 真实落盘数据的 `activeBranchId` 恒为 `main-<createdAt>`（见 renderer chatSessionFactories），`activeTimelineKey`
 * 恒为 `branch:main-<createdAt>`；本兜底只在 `activeBranchId` **缺席**时生效——取值 `main` **与落盘前缀兼容**，
 * 且与 renderer 持久化层的既有回落一致。曾三处分歧（renderer `'main'` / StateStore `'active'` / 镜像 `'active'`）
 * 收敛到本常量；镜像/读装配器/StateStore 一律派生，避免缺席时算出与 writer 不一致的 timeline key（查不到 active
 * timeline → 空镜像）。
 */
export const DEFAULT_ACTIVE_BRANCH_ID = 'main'

/** 线性主线 timeline key（`branch:` 前缀单源，P3-11）。 */
export function branchTimelineKey(branchId: string): string {
  return `branch:${branchId}`
}
