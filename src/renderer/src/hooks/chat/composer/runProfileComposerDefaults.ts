import { RunProfileDefinitions } from '@shared/constants/runProfiles'
import type {
  AgentExperienceMode,
  CodingOrchestratorMode,
  RunProfileSelectionId,
  ThinkingDepth,
  ToolSurfaceProfileId,
} from '@shared/types'

interface ResolveComposerRunProfileDefaultsInput {
  profile: RunProfileSelectionId
  teamModeAvailable: boolean
  canUseOrchestrator: boolean
}

interface ComposerRunProfileDefaults {
  thinkingDepth: ThinkingDepth
  toolSurfaceProfile: ToolSurfaceProfileId
  agentExperienceMode: AgentExperienceMode
  orchestratorMode: CodingOrchestratorMode
}

function resolveComposerRunProfileDefaults(
  input: ResolveComposerRunProfileDefaultsInput
): Nullable<ComposerRunProfileDefaults> {
  if (input.profile === 'auto') {
    return null
  }

  const defaults = RunProfileDefinitions[input.profile].defaults
  return {
    thinkingDepth: defaults.thinkingDepth,
    toolSurfaceProfile: defaults.toolSurfaceProfile,
    agentExperienceMode:
      defaults.agentExperienceMode === 'team' && !input.teamModeAvailable
        ? 'solo'
        : defaults.agentExperienceMode,
    orchestratorMode:
      defaults.orchestratorMode === 'on' && input.canUseOrchestrator ? 'on' : 'off',
  }
}

export { resolveComposerRunProfileDefaults }
export type { ComposerRunProfileDefaults, ResolveComposerRunProfileDefaultsInput }
