import type { ChatPromptFeatureId } from '@velaros-ai/agent/protocol'

import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import {
  DesktopPluginPromptFeatures,
  filterDesktopPromptFeaturesForScope,
} from '@shared/capabilities/DesktopPromptFeatures'

export const DesktopRuntimeClosablePromptFeatures: readonly ChatPromptFeatureId[] = ['proposal']

export function hasDesktopHtmlArtifactPromptFeature(
  features: readonly ChatPromptFeatureId[] = []
): boolean {
  return features.includes('html-artifact')
}

export function getUnavailableDesktopPromptFeaturesForScope(
  scope: WorkspaceSpaceKind
): ChatPromptFeatureId[] {
  const available = new Set(filterDesktopPromptFeaturesForScope(DesktopPluginPromptFeatures, scope))
  return DesktopPluginPromptFeatures.filter((feature) => !available.has(feature))
}

export { DesktopPluginPromptFeatures, filterDesktopPromptFeaturesForScope }
