import { type RefObject, useEffect, useRef, useState } from 'react'

import {
  DefaultSettingsTab,
  getSettingsTabForFocusTarget,
  type SettingsFocusTarget,
  type SettingsTab,
} from '@/pages/registry/settingsRouteContract'
import { requestScrollIntoView } from '@/utils/dom/scroll.utils'

interface UseSettingsPageModelInput {
  requestedTab?: SettingsTab
  requestedFocus?: SettingsFocusTarget
  requestedKey?: number
}

interface SettingsPageModel {
  activeTab: SettingsTab
  providerCardRef: RefObject<Nullable<HTMLDivElement>>
  setActiveTab(tab: SettingsTab): void
}

export function useSettingsPageModel({
  requestedTab,
  requestedFocus,
  requestedKey = 0,
}: UseSettingsPageModelInput): SettingsPageModel {
  const [activeTab, setActiveTab] = useState<SettingsTab>(DefaultSettingsTab)
  const providerCardRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const nextTab =
      requestedTab ?? (requestedFocus ? getSettingsTabForFocusTarget(requestedFocus) : null)
    if (!nextTab) return

    setActiveTab(nextTab)

    // Deep link：下一帧滚动到提供商卡片锚点，`requestedKey` 变化可重复触发。
    if (requestedFocus === 'provider') requestScrollIntoView(() => providerCardRef.current)
  }, [requestedFocus, requestedKey, requestedTab])

  return { activeTab, providerCardRef, setActiveTab }
}

export type { SettingsFocusTarget, SettingsTab }
