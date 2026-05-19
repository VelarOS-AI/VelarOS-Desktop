import type {
  AgentRoleId,
  PlanTaskNode,
  SystemConfig,
  TeamModelRouteCategory,
  TeamWorkerModelConfig,
  TeamWorkerType,
} from '@velaros/core/types'

function mapTeamWorkerRole(workerType: PlanTaskNode['workerType']): AgentRoleId {
  switch (workerType) {
    case 'planner':
      return 'architect'
    case 'browser':
      return 'browser'
    case 'coder':
    case 'verifier':
      return 'coder'
    case 'executor':
    case 'scout':
      return 'operator'
    default:
      return 'chat'
  }
}

function mapTeamWorkerRouteCategory(
  workerType: PlanTaskNode['workerType']
): TeamModelRouteCategory {
  switch (workerType) {
    case 'planner':
      return 'planner'
    case 'scout':
      return 'scout'
    case 'browser':
      return 'browser'
    case 'coder':
    case 'executor':
      return 'writer'
    case 'verifier':
      return 'verifier'
    case 'intake':
      return 'classifier'
    default:
      return 'synthesizer'
  }
}

function resolveTeamWorkerModelConfig(
  systemConfig: Pick<SystemConfig, 'thinkingDepth' | 'teamModelMatrix' | 'teamWorkerMaxSteps'>,
  workerType: TeamWorkerType
): TeamWorkerModelConfig {
  const workerConfig = systemConfig.teamModelMatrix[systemConfig.thinkingDepth][workerType]

  return {
    ...workerConfig,
    maxSteps: workerConfig.maxSteps ?? systemConfig.teamWorkerMaxSteps,
  }
}

export { mapTeamWorkerRole, mapTeamWorkerRouteCategory, resolveTeamWorkerModelConfig }
