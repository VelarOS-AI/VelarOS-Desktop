/** 目录失效事件由窗口级 store 消费，页面、聊天和设置共享同一个读取版本。 */
import { useSyncExternalStore } from 'react'

import { hasEnabledFeature } from './featureAvailability'
import { featureCatalogStore } from './featureCatalogStore'

const skipSubscription = () => () => undefined

export function useFeatureCatalog(subscribe = true) {
  const { status, features, profile, environment, error } = useSyncExternalStore(
    subscribe ? featureCatalogStore.subscribe : skipSubscription,
    featureCatalogStore.getSnapshot,
    featureCatalogStore.getSnapshot
  )
  return {
    features,
    environment,
    profile,
    failed: status === 'failed',
    error,
    loading: subscribe && status === 'loading',
    refresh: featureCatalogStore.refresh,
  }
}

export function useFeatureEnabled(id: string): boolean {
  const { features } = useFeatureCatalog()
  return hasEnabledFeature(features, id)
}
