import type { AgentConfig, SystemConfig } from '@shared/types'

type TeamRuntimeConfigOverride = Pick<
  AgentConfig,
  'teamMaxSteps' | 'teamWorkerMaxSteps' | 'teamModelMatrix'
>

function resolveTeamRuntimeSystemConfig(
  systemConfig: SystemConfig,
  override: TeamRuntimeConfigOverride
): SystemConfig {
  const teamMaxSteps = override.teamMaxSteps ?? systemConfig.teamMaxSteps
  const teamWorkerMaxSteps = override.teamWorkerMaxSteps ?? systemConfig.teamWorkerMaxSteps
  const teamModelMatrix = override.teamModelMatrix ?? systemConfig.teamModelMatrix

  if (
    teamMaxSteps === systemConfig.teamMaxSteps &&
    teamWorkerMaxSteps === systemConfig.teamWorkerMaxSteps &&
    teamModelMatrix === systemConfig.teamModelMatrix
  ) {
    return systemConfig
  }

  return {
    ...systemConfig,
    teamMaxSteps,
    teamWorkerMaxSteps,
    teamModelMatrix,
  }
}

export { resolveTeamRuntimeSystemConfig }
