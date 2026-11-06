import type { DesktopFeature, FeatureSelection } from '@velaros/ipc'

/** 只在用户显式选择时取得当前代次，目录刷新不会替换或扩大队列里的授权。 */
export function resolveFeatureSelection(
  installed: readonly DesktopFeature[],
  previous: readonly FeatureSelection[],
  ids: readonly string[]
): FeatureSelection[] {
  const chosen = installed
    .filter(
      (feature) =>
        feature.installed &&
        feature.enabled &&
        feature.generation &&
        ids.includes(feature.generation)
    )
    .map((feature) => ({
      id: feature.id,
      generation: feature.generation!,
      grants: [...feature.grants],
    }))
  return [
    ...chosen,
    ...previous.filter(
      (feature) =>
        ids.includes(feature.generation) && !chosen.some((item) => item.id === feature.id)
    ),
  ]
}
