import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'

import type { SettingsTabItem } from '@components/settings'
import { useRendererPreferences } from '@hooks/app/provider/AppConfigProvider'
import { requestScrollIntoView } from '@utils/dom/scroll.utils'
import type { MessageKey, TranslateParams } from '@/i18n'

import {
  DefaultSettingsTab,
  getSettingsFocusElement,
  getSettingsTabForFocusTarget,
  getVisibleSettingsTabDefinitions,
  isSettingsTabVisible,
  type SettingsFocusTarget,
  type SettingsTab,
  type SettingsTabDefinition,
} from '@/pages/registry/settingsPageTabs'

type SettingsTranslate = (key: MessageKey, params?: TranslateParams) => string
type ProviderCardRef = RefObject<LooseOptional<HTMLDivElement>>

interface UseSettingsPageModelInput {
  requestedTab?: SettingsTab
  requestedFocus?: SettingsFocusTarget
  requestedKey?: number
  t: SettingsTranslate
}

interface SettingsPageModel {
  activeTab: SettingsTab
  providerCardRef: ProviderCardRef
  tabs: SettingsTabItem[]
  visibleTabDefinitions: readonly SettingsTabDefinition[]
  setActiveTab(tab: SettingsTab): void
}

export function useSettingsPageModel({
  requestedTab,
  requestedFocus,
  requestedKey = 0,
  t,
}: UseSettingsPageModelInput): SettingsPageModel {
  const { debugFeaturesEnabled } = useRendererPreferences()
  const [activeTab, setActiveTab] = useState<SettingsTab>(DefaultSettingsTab)
  const providerCardRef = useRef<LooseOptional<HTMLDivElement>>(null)
  const visibleTabDefinitions = useMemo(
    () => getVisibleSettingsTabDefinitions(debugFeaturesEnabled),
    [debugFeaturesEnabled]
  )
  const tabs = useMemo(
    () =>
      visibleTabDefinitions.map(({ value, labelKey }) => ({
        value,
        label: t(labelKey),
      })),
    [t, visibleTabDefinitions]
  )

  // 关闭调试能力时若仍停在 tools 分页，强制回到 system，避免出现空路由。
  useEffect(() => {
    if (!isSettingsTabVisible(activeTab, debugFeaturesEnabled)) {
      setActiveTab(DefaultSettingsTab)
    }
  }, [activeTab, debugFeaturesEnabled])

  useEffect(() => {
    const nextTab =
      requestedTab ?? (requestedFocus ? getSettingsTabForFocusTarget(requestedFocus) : null)

    if (!nextTab || !isSettingsTabVisible(nextTab, debugFeaturesEnabled)) return

    setActiveTab(nextTab)

    // Deep link：下一帧滚动到提供商卡片锚点，`requestedKey` 变化可重复触发。
    if (requestedFocus) {
      requestScrollIntoView(() => getSettingsFocusElement(requestedFocus, { providerCardRef }))
    }
  }, [debugFeaturesEnabled, requestedFocus, requestedKey, requestedTab])

  return {
    activeTab,
    providerCardRef,
    setActiveTab,
    tabs,
    visibleTabDefinitions,
  }
}

export type { SettingsFocusTarget, SettingsPageModel, SettingsTab }
