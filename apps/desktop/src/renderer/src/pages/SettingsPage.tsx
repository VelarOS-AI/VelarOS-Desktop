/**
 * 设置页：分段 Tabs + Deep link（查询串驱动 tab/focus）。
 * `requestedKey` 用时间戳避免相同 tab 重复跳转时不触发滚动复位。
 *
 * 每个 tab 的内容来自**设置分区注册表**（蓝图 §3.5：builtin 与 mod 贡献同一机制），
 * 逐分区包错误边界——一个 mod 的坏设置区不许把整页设置炸成白屏（§3.4 / §十 10.1 铁律 3）。
 */
import { type ReactElement, useMemo } from 'react'
import { TabsContent } from '@velaros-ai/ui/primitives/layout/Tabs'

import {
  BuiltinSettingsContributions,
  materializeModSettingsContributions,
  materializeRemovableFeatureContributions,
  SettingsTabsFrame,
} from '@components/settings'
import { RenderErrorBoundary, renderErrorSelfHealPort } from '@components/shell'
import { useModSettings } from '@hooks/settings/useModSettings'
import { useModSettingValues } from '@hooks/settings/useModSettingValues'
import {
  type SettingsFocusTarget,
  type SettingsTab,
  useSettingsPageModel,
} from '@hooks/settings/useSettingsPageModel'
import { useI18n } from '@/i18n'
import { getVisibleSettingsTabDefinitions } from '@/pages/registry/settingsPageTabs'
import { useCloudFeatureAccess } from '@/runtime/account/CloudAccountContext'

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
  // 注册清单的合成落在页面层：`hooks/settings` 不得 import `components/settings`，而
  // `components/settings` 必须保持 render-only——两侧目录边界夹出来的唯一合法落点就是这里。
  const { overview } = useModSettings()
  const { values, setValue } = useModSettingValues()
  const featureAccess = useCloudFeatureAccess()
  const contributions = useMemo(
    () => [
      ...BuiltinSettingsContributions,
      ...materializeRemovableFeatureContributions({
        petAvailable: featureAccess.experimentalFeatures,
      }),
      ...materializeModSettingsContributions(overview, values, setValue),
    ],
    [featureAccess.experimentalFeatures, overview, setValue, values]
  )
  const model = useSettingsPageModel({
    contributions,
    requestedFocus,
    requestedKey,
    requestedTab,
  })
  const visibleTabDefinitions = getVisibleSettingsTabDefinitions(model.visibility)
  // 产品自有 tab 走编译期文案键，mod 自建 tab 走它自己的展示名——两者只有取标签这一处不同。
  const tabs = visibleTabDefinitions.map(({ value, labelKey, label }) => ({
    value,
    label: labelKey ? t(labelKey) : (label ?? value),
  }))
  const renderContext = {
    providerCardRef: model.providerCardRef,
    t,
    openDomain: model.setActiveTab,
  }

  return (
    <SettingsTabsFrame
      title={t('settings.title')}
      tabs={tabs}
      value={model.activeTab}
      onValueChange={(value) => model.setActiveTab(value as SettingsTab)}
    >
      {visibleTabDefinitions.map((definition) => (
        <TabsContent key={definition.value} value={definition.value}>
          {definition.contributions.map((contribution) => (
            <RenderErrorBoundary
              key={contribution.id}
              scope={`settings-contribution:${contribution.id}`}
              selfHeal={renderErrorSelfHealPort}
              resetKeys={[contribution]}
              // 逐贡献降级：坏分区变成一行可读提示，同 tab 的其余分区照常渲染。
              fallback={(error) => (
                <div role="alert">
                  {t('settings.contributionRenderFailed', {
                    source: contribution.source?.modName ?? contribution.id,
                    reason: error.message,
                  })}
                </div>
              )}
            >
              {contribution.render(renderContext)}
            </RenderErrorBoundary>
          ))}
        </TabsContent>
      ))}
    </SettingsTabsFrame>
  )
}

export default SettingsPage
