import {
  getRunProfileSelectionDefaults,
  isRunProfileExperimentalFeatureAllowed,
} from '@velaros/core/constants/runProfiles'
import type {
  CodingOrchestratorMode,
  RunProfileSelectionId,
  ThinkingDepth,
  ToolSurfaceProfileId,
} from '@velaros/core/types'

function resolveCanUseExperimentalFeatures(profile: RunProfileSelectionId): boolean {
  return isRunProfileExperimentalFeatureAllowed(profile, 'orchestrator')
}

interface ResolveComposerRunProfileDefaultsInput {
  profile: RunProfileSelectionId
  canUseExperimentalFeatures: boolean
}

interface ComposerRunProfileDefaults {
  thinkingDepth: ThinkingDepth
  toolSurfaceProfile: ToolSurfaceProfileId
  orchestratorMode: CodingOrchestratorMode
}

function resolveComposerRunProfileDefaults(
  input: ResolveComposerRunProfileDefaultsInput
): Nullable<ComposerRunProfileDefaults> {
  if (input.profile === 'auto') return null

  const defaults = getRunProfileSelectionDefaults(input.profile)
  if (!defaults) return null

  return {
    thinkingDepth: defaults.thinkingDepth,
    toolSurfaceProfile: defaults.toolSurfaceProfile,
    orchestratorMode:
      defaults.orchestratorMode === 'on' && input.canUseExperimentalFeatures ? 'on' : 'off',
  }
}

export { resolveCanUseExperimentalFeatures, resolveComposerRunProfileDefaults }
export type { ComposerRunProfileDefaults, ResolveComposerRunProfileDefaultsInput }
