/**
 * 设置页：分段 Tabs + Deep link（查询串驱动 tab/focus）。
 * `requestedKey` 用时间戳避免相同 tab 重复跳转时不触发滚动复位。
 */
import type { ReactElement } from 'react'

import { TabsContent } from '@velaros/ui/primitives/layout/Tabs'

import { SettingsTabsFrame } from '@components/settings'
import {
  type SettingsFocusTarget,
  type SettingsTab,
  useSettingsPageModel,
} from '@hooks/settings/useSettingsPageModel'
import { useI18n } from '@/i18n'
import { getVisibleSettingsTabDefinitions } from '@/pages/registry/settingsPageTabs'

export type { SettingsFocusTarget, SettingsTab } from '@hooks/settings/useSettingsPageModel'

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
  const model = useSettingsPageModel({ requestedFocus, requestedKey, requestedTab })
  const visibleTabDefinitions = getVisibleSettingsTabDefinitions(
    model.debugFeaturesEnabled,
    model.featureAccess,
    model.hasInstalledAppResourcePlugins
  )
  const tabs = visibleTabDefinitions.map(({ value, labelKey }) => ({
    value,
    label: t(labelKey),
  }))

  return (
    <SettingsTabsFrame
      title={t('settings.title')}
      tabs={tabs}
      value={model.activeTab}
      onValueChange={(value) => model.setActiveTab(value as SettingsTab)}
    >
      {visibleTabDefinitions.map((definition) => (
        <TabsContent key={definition.value} value={definition.value}>
          {definition.render({ providerCardRef: model.providerCardRef, t })}
        </TabsContent>
      ))}
    </SettingsTabsFrame>
  )
}

export default SettingsPage
