import type { AgentConfig, SystemConfig } from '@shared/types'

type TeamRuntimeConfigOverride = Pick<AgentConfig, 'teamModelMatrix'>

function resolveTeamRuntimeSystemConfig(
  systemConfig: SystemConfig,
  override: TeamRuntimeConfigOverride
): SystemConfig {
  const teamModelMatrix = override.teamModelMatrix ?? systemConfig.teamModelMatrix

  if (teamModelMatrix === systemConfig.teamModelMatrix) {
    return systemConfig
  }

  return {
    ...systemConfig,
    teamModelMatrix,
  }
}

export { resolveTeamRuntimeSystemConfig }
