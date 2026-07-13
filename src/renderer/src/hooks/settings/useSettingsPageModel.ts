import { type RefObject, useEffect, useRef, useState } from 'react'

import { useRendererPreferences } from '@hooks/app/provider/AppConfigProvider'
import { useInstalledAppResourcePluginIds } from '@hooks/app/useAppResourcePluginAvailability'
import { requestScrollIntoView } from '@utils/dom/scroll.utils'
import {
  DefaultSettingsTab,
  getSettingsFocusElement,
  getSettingsTabForFocusTarget,
  isSettingsTabVisible,
  type SettingsFocusTarget,
  type SettingsTab,
} from '@/pages/registry/settingsPageTabs'
import { useCloudFeatureAccess } from '@/runtime/account/CloudAccountContext'
import type { CloudFeatureAccessSnapshot } from '@/runtime/account/cloudAccountModel'

type ProviderCardRef = RefObject<LooseOptional<HTMLDivElement>>

interface UseSettingsPageModelInput {
  requestedTab?: SettingsTab
  requestedFocus?: SettingsFocusTarget
  requestedKey?: number
}

interface SettingsPageModel {
  activeTab: SettingsTab
  debugFeaturesEnabled: boolean
  featureAccess: CloudFeatureAccessSnapshot
  hasInstalledAppResourcePlugins: boolean
  providerCardRef: ProviderCardRef
  setActiveTab(tab: SettingsTab): void
}

export function useSettingsPageModel({
  requestedTab,
  requestedFocus,
  requestedKey = 0,
}: UseSettingsPageModelInput): SettingsPageModel {
  const { debugFeaturesEnabled } = useRendererPreferences()
  const featureAccess = useCloudFeatureAccess()
  const hasInstalledAppResourcePlugins = useInstalledAppResourcePluginIds().size > 0
  const [activeTab, setActiveTab] = useState<SettingsTab>(DefaultSettingsTab)
  const providerCardRef = useRef<LooseOptional<HTMLDivElement>>(null)

  // 关闭调试能力时若仍停在 tools 分页，强制回到 system，避免出现空路由。
  useEffect(() => {
    if (
      !isSettingsTabVisible(
        activeTab,
        debugFeaturesEnabled,
        featureAccess,
        hasInstalledAppResourcePlugins
      )
    ) {
      setActiveTab(DefaultSettingsTab)
    }
  }, [activeTab, debugFeaturesEnabled, featureAccess, hasInstalledAppResourcePlugins])

  useEffect(() => {
    const nextTab =
      requestedTab ?? (requestedFocus ? getSettingsTabForFocusTarget(requestedFocus) : null)

    if (
      !nextTab ||
      !isSettingsTabVisible(
        nextTab,
        debugFeaturesEnabled,
        featureAccess,
        hasInstalledAppResourcePlugins
      )
    )
      return

    setActiveTab(nextTab)

    // Deep link：下一帧滚动到提供商卡片锚点，`requestedKey` 变化可重复触发。
    if (requestedFocus) {
      requestScrollIntoView(() => getSettingsFocusElement(requestedFocus, { providerCardRef }))
    }
  }, [
    debugFeaturesEnabled,
    featureAccess,
    hasInstalledAppResourcePlugins,
    requestedFocus,
    requestedKey,
    requestedTab,
  ])

  return {
    activeTab,
    debugFeaturesEnabled,
    featureAccess,
    hasInstalledAppResourcePlugins,
    providerCardRef,
    setActiveTab,
  }
}

export type { SettingsFocusTarget, SettingsPageModel, SettingsTab }
