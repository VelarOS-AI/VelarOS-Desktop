import type { DesktopFeature, FeatureSelection } from '@velaros/ipc'

import { hasEnabledFeature, isFeatureEnabled } from './featureAvailability'

/** 显式选择只固定初始引用的安装代次，目录刷新不替换队列中的版本。 */
export function resolveFeatureSelection(
  installed: readonly DesktopFeature[],
  previous: readonly FeatureSelection[],
  ids: readonly string[]
): FeatureSelection[] {
  const chosen = installed
    .filter(
      (feature) =>
        isFeatureEnabled(feature) && feature.generation && ids.includes(feature.generation)
    )
    .map((feature) => ({
      id: feature.id,
      generation: feature.generation!,
    }))
  return [
    ...chosen,
    ...previous.filter(
      (feature) =>
        hasEnabledFeature(installed, feature.id) &&
        ids.includes(feature.generation) &&
        !chosen.some((item) => item.id === feature.id)
    ),
  ]
}
