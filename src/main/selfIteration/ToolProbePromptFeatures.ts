import { normalizePromptFeatures } from '@velaros/core/constants/promptFeatures'

import type {
  ChatPromptFeatureId,
  SelfIterationSupervisorProbeToolRequest,
  SelfIterationSupervisorRuntimeContextRequest,
} from '@shared/types'

import { resolvePluginPromptFeaturesForProfile } from './PluginProfileConfig'

function resolveToolProbePromptFeatures(
  request: SelfIterationSupervisorProbeToolRequest | SelfIterationSupervisorRuntimeContextRequest
): ChatPromptFeatureId[] {
  return normalizePromptFeatures(
    resolvePluginPromptFeaturesForProfile(request.workspaceRoot, request.pluginProfile)
  )
}

export { resolveToolProbePromptFeatures }
