/**
 * 设置页：分段 Tabs + Deep link（查询串驱动 tab/focus）。
 * `requestedKey` 用时间戳避免相同 tab 重复跳转时不触发滚动复位。
 *
 * 每个 tab 的内容包一层错误边界：一个坏掉的设置区只变成一行提示，不把整页设置炸成白屏。
 */
import type { ReactElement, RefObject } from 'react'

import { TabsContent } from '@velaros-ai/ui/primitives/layout/Tabs'

import { ModelSettingsSection } from '@/components/settings/ModelSettingsSection'
import { PermissionsSettingsSection } from '@/components/settings/sections/PermissionsSettingsSection'
import { PreferencesSettingsSection } from '@/components/settings/sections/PreferencesSettingsSection'
import { SettingsTabsFrame } from '@/components/settings/SettingsTabsFrame'
import {
  RenderErrorBoundary,
  renderErrorSelfHealPort,
} from '@/components/shell/RenderErrorBoundary'
import { BrowserPreferencesSettingsSection } from '@/features/browser/BrowserPreferencesSettingsSection'
import { MemorySettingsSection } from '@/features/memory/MemorySettingsSection'
import { PluginSettingsSection } from '@/features/plugins/PluginSettingsSection'
import { SkillSettingsSection } from '@/features/skills/SkillSettingsSection'
import {
  type SettingsFocusTarget,
  type SettingsTab,
  useSettingsPageModel,
} from '@/hooks/settings/useSettingsPageModel'
import { useI18n } from '@/i18n/core/I18nContext'
import { SettingsTabRouteDefinitions } from '@/pages/registry/settingsRouteContract'

export type { SettingsFocusTarget, SettingsTab } from '@/hooks/settings/useSettingsPageModel'

function renderSettingsTab(
  tab: SettingsTab,
  providerCardRef: RefObject<Nullable<HTMLDivElement>>
): ReactElement {
  switch (tab) {
    case 'preferences':
      return (
        <>
          <PreferencesSettingsSection />
          <BrowserPreferencesSettingsSection />
        </>
      )
    case 'permissions':
      return <PermissionsSettingsSection />
    case 'model':
      return <ModelSettingsSection providerCardRef={providerCardRef} />
    case 'plugins':
      return <PluginSettingsSection />
    case 'skills':
      return <SkillSettingsSection />
    case 'memory':
      return <MemorySettingsSection />
  }
}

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

  return (
    <SettingsTabsFrame
      title={t('settings.title')}
      tabs={SettingsTabRouteDefinitions.map(({ value, labelKey }) => ({
        value,
        label: t(labelKey),
      }))}
      value={model.activeTab}
      onValueChange={(value) => model.setActiveTab(value as SettingsTab)}
    >
      {SettingsTabRouteDefinitions.map(({ value, labelKey }) => (
        <TabsContent key={value} value={value}>
          <RenderErrorBoundary
            scope={`settings-tab:${value}`}
            selfHeal={renderErrorSelfHealPort}
            fallback={(error) => (
              <div role="alert">
                {t('settings.contributionRenderFailed', {
                  source: t(labelKey),
                  reason: error.message,
                })}
              </div>
            )}
          >
            {renderSettingsTab(value, model.providerCardRef)}
          </RenderErrorBoundary>
        </TabsContent>
      ))}
    </SettingsTabsFrame>
  )
}

export default SettingsPage
