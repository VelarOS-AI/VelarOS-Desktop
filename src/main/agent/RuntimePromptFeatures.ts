import { normalizePromptFeatures } from '@velaros/core/constants/promptFeatures'
import type { ChatPromptFeatureId } from '@velaros/core/types'

const BrowserPromptFeatureId = 'browser' satisfies ChatPromptFeatureId

function resolveRuntimePromptFeatures(args: {
  promptFeatures?: readonly ChatPromptFeatureId[]
  browserModeActive: boolean
}): ChatPromptFeatureId[] {
  const runtimePromptFeatures: ChatPromptFeatureId[] = args.browserModeActive
    ? [BrowserPromptFeatureId]
    : []

  return normalizePromptFeatures([
    ...(args.promptFeatures ?? []),
    ...runtimePromptFeatures,
  ])
}

export { resolveRuntimePromptFeatures }
