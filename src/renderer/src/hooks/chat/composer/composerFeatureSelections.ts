import type { FeatureSelection } from '@velaros/ipc'

import { RemovedFeatureSelections } from '@shared/conversation/RemovedFeatureSelections'

/** 迟到的草稿恢复、发送失败回填和排队提交共享同一份卸载记录。 */
export const removedComposerFeatures = new RemovedFeatureSelections()

export function cleanComposerFeatures<T extends { features?: readonly FeatureSelection[] }>(
  item: T
): T {
  if (!item.features?.length) return item
  const features = removedComposerFeatures.filter(item.features)
  return features === item.features ? item : { ...item, features }
}
