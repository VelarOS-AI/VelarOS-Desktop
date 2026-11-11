import type { DesktopFeature, FeatureSelection } from '@velaros/ipc'

/** 显式选择只固定初始引用的安装代次，目录刷新不替换队列中的版本。 */
export function resolveFeatureSelection(
  installed: readonly DesktopFeature[],
  previous: readonly FeatureSelection[],
  ids: readonly string[]
): FeatureSelection[] {
  const chosen = installed
    .filter(
      (feature) => feature.installed && feature.generation && ids.includes(feature.generation)
    )
    .map((feature) => ({
      id: feature.id,
      generation: feature.generation!,
    }))
  return [
    ...chosen,
    ...previous.filter(
      (feature) =>
        ids.includes(feature.generation) && !chosen.some((item) => item.id === feature.id)
    ),
  ]
}
