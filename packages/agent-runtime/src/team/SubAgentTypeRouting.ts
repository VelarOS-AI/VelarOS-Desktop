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
    // edit 与 verify 共享同一把 workspace-mutate 租约：edit 改文件、verify 跑测试/命令都可能
    // 触碰工作区文件，shell 执行不走单文件内核队列，因此用同 scope 把"改"与"边改边跑"彻底串行，
    // 杜绝并发写竞态。代价是损失 edit↔verify 的并行度（同一时刻只放行一个工作区变更者）。
    writeScope:
      subagentType === 'edit' || subagentType === 'verify' ? 'workspace-mutate' : null,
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
