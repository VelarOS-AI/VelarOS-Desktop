import type {
  AgentDelegationContract,
  AgentRoleExpectedOutputKind,
  AgentRoleId,
  AgentRoleProfileConfig,
  AgentSkillDescriptor,
  ToolCategoryId,
  WorkflowType,
} from '@shared/types'

interface AgentRoleContract extends AgentRoleProfileConfig {
  workflowTypes: WorkflowType[]
  responsibilities: string[]
  expectedOutputKind: AgentRoleExpectedOutputKind
}

interface AgentRoleDefinition extends AgentRoleContract {
  builtIn: boolean
}

interface ResolveAgentRoleOptions {
  lockedRoleId?: AgentRoleId | null
  browserModeActive: boolean
  hasWorkspaceRoot: boolean
  knownToolNames: string[]
  selectedSkillIds?: string[]
}

interface AgentRoleResolution {
  id: AgentRoleId
  label: string
  description: string
  workflowType: WorkflowType
  systemPrompt: string
  skillMarkdown: string
  skillDescriptors: AgentSkillDescriptor[]
  enabledToolCategories: ToolCategoryId[]
  allowedTools: string[]
  usesCodingContext: boolean
  nextAllowedRoles: AgentRoleId[]
  routeNote: string
  contract: AgentRoleContract
}

export type {
  AgentDelegationContract,
  AgentRoleContract,
  AgentRoleDefinition,
  AgentRoleExpectedOutputKind,
  AgentRoleResolution,
  ResolveAgentRoleOptions,
  WorkflowType,
}
