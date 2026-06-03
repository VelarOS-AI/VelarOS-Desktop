/**
 * 设置页：分段 Tabs + Deep link（查询串驱动 tab/focus）。
 * `requestedKey` 用时间戳避免相同 tab 重复跳转时不触发滚动复位。
 */
import { type ReactElement, useEffect, useMemo, useRef, useState } from 'react'

import { TabsContent } from '@velaros/ui-foundation/layout/Tabs'

import { SettingsTabsFrame } from '@components/settings'
import { useRendererPreferences } from '@hooks/app/provider/AppConfigProvider'
import { requestScrollIntoView } from '@utils/dom/scroll.utils'
import { useI18n } from '@/i18n'

import {
  DefaultSettingsTab,
  getSettingsFocusElement,
  getSettingsTabForFocusTarget,
  getVisibleSettingsTabDefinitions,
  isSettingsTabVisible,
  type SettingsFocusTarget,
  type SettingsTab,
} from './registry/settingsPageTabs'

export type { SettingsFocusTarget, SettingsTab } from './registry/settingsPageTabs'

interface SettingsPageProps {
  requestedTab?: SettingsTab
  requestedFocus?: SettingsFocusTarget
  requestedKey?: number
}

function SettingsPage({
  requestedTab,
  requestedFocus,
  requestedKey = 0,
}: SettingsPageProps): ReactElement {
  const { t } = useI18n()
  const { debugFeaturesEnabled } = useRendererPreferences()
  const [activeTab, setActiveTab] = useState<SettingsTab>(DefaultSettingsTab)
  const providerCardRef = useRef<LooseOptional<HTMLDivElement>>(null)

  const visibleTabDefinitions = useMemo(
    () => getVisibleSettingsTabDefinitions(debugFeaturesEnabled),
    [debugFeaturesEnabled]
  )
  const tabs = visibleTabDefinitions.map(({ value, labelKey }) => ({
    value,
    label: t(labelKey),
  }))

  // 关闭调试能力时若仍停在 tools 分页，强制回到 system，避免出现空路由。
  useEffect(() => {
    if (!isSettingsTabVisible(activeTab, debugFeaturesEnabled)) {
      setActiveTab(DefaultSettingsTab)
    }
  }, [activeTab, debugFeaturesEnabled])

  useEffect(() => {
    const nextTab =
      requestedTab ?? (requestedFocus ? getSettingsTabForFocusTarget(requestedFocus) : null)

    if (!nextTab || !isSettingsTabVisible(nextTab, debugFeaturesEnabled)) {
      return
    }

    setActiveTab(nextTab)

    // Deep link：下一帧滚动到提供商卡片锚点，`requestedKey` 变化可重复触发。
    if (requestedFocus) {
      requestScrollIntoView(() => getSettingsFocusElement(requestedFocus, { providerCardRef }))
    }
  }, [debugFeaturesEnabled, requestedFocus, requestedKey, requestedTab])

  return (
    <SettingsTabsFrame
      title={t('settings.title')}
      tabs={tabs}
      value={activeTab}
      onValueChange={(value) => setActiveTab(value as SettingsTab)}
    >
      {visibleTabDefinitions.map((definition) => (
        <TabsContent key={definition.value} value={definition.value}>
          {definition.render({ providerCardRef, t })}
        </TabsContent>
      ))}
    </SettingsTabsFrame>
  )
}

export default SettingsPage
