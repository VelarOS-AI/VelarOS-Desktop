import React, { useEffect, useRef, useState } from 'react'
import { useRendererPreferences } from '@/hooks/app/provider/AppConfigProvider'
import {
  MemorySettingsPanel,
  ModelSettingsSection,
  PermissionsSettingsSection,
  SkillSettingsPanel,
  SystemSettingsSection,
  ToolSettingsPanel,
} from '@/components/settings'
import {
  ScrollArea,
  SettingsSection,
  Stack,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@/components/ui'
import { useI18n } from '@/i18n'
import styles from '@/styles/pages/SettingsPage.module.css'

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
}: SettingsPageProps): React.ReactElement {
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
    <ScrollArea className={styles.root}>
      <Stack className={styles.inner} gap="md">
        <Tabs value={activeTab} onValueChange={(value) => setActiveTab(value as SettingsTab)}>
          <div className={styles.header}>
            <p className={styles.pageTitle}>{t('settings.title')}</p>
            <TabsList>
              {tabs.map((tab) => (
                <TabsTrigger key={tab.value} value={tab.value}>
                  {tab.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </div>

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
            <SettingsSection
              title={t('settings.tabMemory')}
              description={t('memory.panelDescription')}
            >
              <MemorySettingsPanel />
            </SettingsSection>
          </TabsContent>
          <TabsContent value="skills">
            <SettingsSection
              title={t('settings.tabSkills')}
              description={t('settings.skillSectionDescription')}
            >
              <SkillSettingsPanel />
            </SettingsSection>
          </TabsContent>
          {debugFeaturesEnabled && (
            <TabsContent value="tools">
              <SettingsSection title={t('settings.tabTools')}>
                <ToolSettingsPanel />
              </SettingsSection>
            </TabsContent>
          )}
        </Tabs>
      </Stack>
    </ScrollArea>
  )
}
