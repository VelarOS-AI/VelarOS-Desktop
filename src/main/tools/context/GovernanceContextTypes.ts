import type { AgentRoleId, ToolCategoryId } from '@velaros-ai/agent/protocol'

/** 委派前的治理检查输入。 */
export interface DelegationInspectionInput {
  /** 当前发起委派的角色。 */
  currentRoleId: AgentRoleId
  /** 计划委派到的目标角色。 */
  targetRoleId: AgentRoleId
  /** 当前角色允许的下一跳角色列表。 */
  allowedNextRoles: AgentRoleId[]
  /** 委派任务标题。 */
  title?: string
  /** 委派任务正文。 */
  task: string
  /** 额外上下文。 */
  context?: string
  /** 子 Agent 身份说明。 */
  identity?: string
  /** 子 Agent 需要的工具类别。 */
  requestedToolCategories: ToolCategoryId[]
  /** 当前 session 是否有工作区 root。 */
  hasProjectRoot: boolean
}

/** 委派治理检查结果。 */
export interface DelegationInspectionResult {
  /** 是否允许本次委派。 */
  allowed: boolean
  /** 允许或拒绝的原因。 */
  reason: string
  /** 治理判断置信度。 */
  confidence: number
  /** 如果目标角色不合适，给出的替代角色。 */
  suggestedRoleId: Nullable<AgentRoleId>
  /** 建议授予子 Agent 的工具类别。 */
  suggestedToolCategories: ToolCategoryId[]
  /** 给模型的补充指引。 */
  guidance: Nullable<string>
}

/** 工具治理 API，当前主要用于校验子 Agent 委派是否合理。 */
export interface ToolGovernanceApi {
  inspectDelegation: (input: DelegationInspectionInput) => Promise<DelegationInspectionResult>
}
