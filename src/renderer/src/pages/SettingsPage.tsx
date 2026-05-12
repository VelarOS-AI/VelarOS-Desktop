import { useEffect, useRef, useState, type ReactElement } from 'react'
import { useRendererPreferences } from '@/hooks/app/provider/AppConfigProvider'
import {
  MemorySettingsSection,
  ModelSettingsSection,
  PermissionsSettingsSection,
  SettingsTabsFrame,
  SkillSettingsPanel,
  SystemSettingsSection,
  ToolSettingsPanel,
} from '@/components/settings'
import { SettingsSection, TabsContent } from '@/components/ui'
import { useI18n } from '@/i18n'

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

    window.requestAnimationFrame(() => {
      targetRef.current?.scrollIntoView({
        block: 'start',
        behavior: 'smooth',
      })
    })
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
