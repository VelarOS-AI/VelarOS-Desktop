import type { SubAgentTypeId } from '@velaros/core/constants/subAgent'
import { SubAgentToolCategoriesByType } from '@velaros/core/constants/subAgent'
import type {
  AgentRoleId,
  TeamExecutionPhase,
  TeamModelRouteCategory,
  TeamWorkerType,
  ToolCategoryId,
} from '@velaros/core/types'

import { mapTeamWorkerRole, mapTeamWorkerRouteCategory } from './WorkerRouting'

const SubAgentTypeToWorkerType: Record<SubAgentTypeId, TeamWorkerType> = {
  explore: 'scout',
  edit: 'coder',
  verify: 'verifier',
  general: 'synthesizer',
  browser: 'browser',
}

interface ResolvedSubAgentTypeConfig {
  subagentType: SubAgentTypeId
  workerType: TeamWorkerType
  roleId: AgentRoleId
  routeCategory: TeamModelRouteCategory
  toolCategories: readonly ToolCategoryId[]
  writeScope: Nullable<string>
}

function resolveSubAgentTypeConfig(subagentType: SubAgentTypeId): ResolvedSubAgentTypeConfig {
  const workerType = SubAgentTypeToWorkerType[subagentType]
  return {
    subagentType,
    workerType,
    roleId: mapTeamWorkerRole(workerType),
    routeCategory: mapTeamWorkerRouteCategory(workerType),
    toolCategories: SubAgentToolCategoriesByType[subagentType],
    writeScope: subagentType === 'edit' ? 'sub-agent-edit' : null,
  }
}

function mapSubAgentWorkerPhase(subagentType: SubAgentTypeId): TeamExecutionPhase {
  switch (subagentType) {
    case 'explore':
      return 'researching'
    case 'verify':
      return 'verifying'
    case 'browser':
      return 'executing-tool'
    case 'edit':
    case 'general':
    default:
      return 'executing'
  }
}

export { mapSubAgentWorkerPhase,resolveSubAgentTypeConfig, SubAgentTypeToWorkerType }
export type { ResolvedSubAgentTypeConfig }
