import type { ChatPromptFeatureId } from '@velaros/ipc/protocol'

export function hasDesktopHtmlArtifactPromptFeature(
  features: readonly ChatPromptFeatureId[] = []
): boolean {
  return features.includes('html-artifact')
}
