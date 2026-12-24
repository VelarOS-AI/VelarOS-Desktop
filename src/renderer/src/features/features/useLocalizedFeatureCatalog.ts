/** 展示文案随界面语言变化，目录原文、技术 ID 和安装代次保持独立。 */
import { useMemo } from 'react'
import type { DesktopFeature } from '@velaros/ipc'
import { resolveFeatureText, type FeatureText } from '@velaros/ipc/feature-contract'

import { useI18n } from '@/i18n/core/I18nContext'

import { useFeatureCatalog } from './useFeatureCatalog'

export interface LocalizedDesktopFeature extends DesktopFeature {
  readonly text: FeatureText
}

export function useLocalizedFeatureCatalog(subscribe = true) {
  const catalog = useFeatureCatalog(subscribe)
  const { locale } = useI18n()
  const features = useMemo<LocalizedDesktopFeature[]>(
    () =>
      catalog.features.map((feature) => ({
        ...feature,
        text: resolveFeatureText(feature, locale),
      })),
    [catalog.features, locale]
  )
  return { ...catalog, features }
}
