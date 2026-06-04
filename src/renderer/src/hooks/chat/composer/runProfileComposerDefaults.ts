import { getRunProfileSelectionDefaults } from '@shared/constants/runProfiles'
import type {
  CodingOrchestratorMode,
  RunProfileSelectionId,
  ThinkingDepth,
  ToolSurfaceProfileId,
} from '@shared/types'

interface ResolveComposerRunProfileDefaultsInput {
  profile: RunProfileSelectionId
  canUseOrchestrator: boolean
}

interface ComposerRunProfileDefaults {
  thinkingDepth: ThinkingDepth
  toolSurfaceProfile: ToolSurfaceProfileId
  orchestratorMode: CodingOrchestratorMode
}

function resolveComposerRunProfileDefaults(
  input: ResolveComposerRunProfileDefaultsInput
): Nullable<ComposerRunProfileDefaults> {
  if (input.profile === 'auto') {
    return null
  }

  const defaults = getRunProfileSelectionDefaults(input.profile)
  if (!defaults) {
    return null
  }

  return {
    thinkingDepth: defaults.thinkingDepth,
    toolSurfaceProfile: defaults.toolSurfaceProfile,
    orchestratorMode:
      defaults.orchestratorMode === 'on' && input.canUseOrchestrator ? 'on' : 'off',
  }
}

export { resolveComposerRunProfileDefaults }
export type { ComposerRunProfileDefaults, ResolveComposerRunProfileDefaultsInput }
