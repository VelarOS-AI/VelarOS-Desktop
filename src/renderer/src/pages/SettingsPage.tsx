/**
 * 设置页：分段 Tabs + Deep link（查询串驱动 tab/focus）。
 * `requestedKey` 用时间戳避免相同 tab 重复跳转时不触发滚动复位。
 */
import { useEffect, useRef, useState, type ReactElement } from 'react'
import { useRendererPreferences } from '@hooks/app/provider/AppConfigProvider'
import {
  MemorySettingsSection,
  ModelSettingsSection,
  PermissionsSettingsSection,
  SettingsTabsFrame,
  SkillSettingsPanel,
  SystemSettingsSection,
  ToolSettingsPanel,
} from '@components/settings'
import { TabsContent } from '@velaros/ui-foundation'
import { SettingsSection } from '@velaros/ui-velar'
import { useI18n } from '@/i18n'
import { requestScrollIntoView } from '@utils/dom/scroll.utils'

export type SettingsTab = 'system' | 'permissions' | 'model' | 'memory' | 'skills' | 'tools'
export type SettingsFocusTarget = 'provider'

interface SettingsPageProps {
  requestedTab?: SettingsTab
  requestedFocus?: SettingsFocusTarget
  requestedKey?: number
}

export function SettingsPage({
  requestedTab,
  requestedFocus,
  requestedKey = 0,
}: SettingsPageProps): ReactElement {
  const { t } = useI18n()
  const { debugFeaturesEnabled } = useRendererPreferences()
  const [activeTab, setActiveTab] = useState<SettingsTab>('system')
  const providerCardRef = useRef<HTMLDivElement | null>(null)

  const tabs = [
    { value: 'system' as const, label: t('settings.tabSystem') },
    { value: 'permissions' as const, label: t('settings.tabPermissions') },
    { value: 'model' as const, label: t('settings.tabModel') },
    { value: 'memory' as const, label: t('settings.tabMemory') },
    { value: 'skills' as const, label: t('settings.tabSkills') },
    ...(debugFeaturesEnabled ? [{ value: 'tools' as const, label: t('settings.tabTools') }] : []),
  ]

  // 关闭调试能力时若仍停在 tools 分页，强制回到 system，避免出现空路由。
  useEffect(() => {
    if (!debugFeaturesEnabled && activeTab === 'tools') {
      setActiveTab('system')
    }
  }, [activeTab, debugFeaturesEnabled])

  useEffect(() => {
    if (!requestedTab) {
      return
    }

    setActiveTab(requestedTab)
    const targetRef = providerCardRef

    // Deep link：下一帧滚动到提供商卡片锚点，`requestedKey` 变化可重复触发。
    requestScrollIntoView(() => targetRef.current)
  }, [requestedFocus, requestedKey, requestedTab])

  return (
    <SettingsTabsFrame
      title={t('settings.title')}
      tabs={tabs}
      value={activeTab}
      onValueChange={(value) => setActiveTab(value as SettingsTab)}
    >
      <TabsContent value="system">
        <SystemSettingsSection />
      </TabsContent>
      <TabsContent value="permissions">
        <PermissionsSettingsSection />
      </TabsContent>
      <TabsContent value="model">
        <ModelSettingsSection providerCardRef={providerCardRef} />
      </TabsContent>
      <TabsContent value="memory">
        <MemorySettingsSection />
      </TabsContent>
      <TabsContent value="skills">
        <SkillSettingsPanel />
      </TabsContent>
      {debugFeaturesEnabled && (
        <TabsContent value="tools">
          <SettingsSection title={t('settings.tabTools')}>
            <ToolSettingsPanel />
          </SettingsSection>
        </TabsContent>
      )}
    </SettingsTabsFrame>
  )
}
