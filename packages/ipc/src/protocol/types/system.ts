import type { ToolCategoryId } from './tool'

export type AppLocale = 'zh-CN' | 'en-US'

/** Product-owned role identifier. Core does not register built-in roles. */
export type AgentRoleId = string
export type WorkflowType = string
export type AgentRoleExpectedOutputKind = string

export interface AgentDelegationContract {
  title: string
  objective: string
  targetRoleId: AgentRoleId
  authorizedContext?: string
  authorizedToolCategories: ToolCategoryId[]
  expectedOutput: AgentRoleExpectedOutputKind
  canDelegateFurther: boolean
  delegatedByRoleId: AgentRoleId
  identity?: string
}
