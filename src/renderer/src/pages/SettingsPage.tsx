import { BrainIcon } from '@phosphor-icons/react/dist/csr/Brain'
import { CpuIcon } from '@phosphor-icons/react/dist/csr/Cpu'
import { PuzzlePieceIcon } from '@phosphor-icons/react/dist/csr/PuzzlePiece'
import { ShieldCheckIcon } from '@phosphor-icons/react/dist/csr/ShieldCheck'
import { SlidersHorizontalIcon } from '@phosphor-icons/react/dist/csr/SlidersHorizontal'
import { useSize } from 'ahooks'
import { type ReactElement, type RefObject, useRef } from 'react'

import { Tabs, TabsContent, TabsList, TabsTrigger } from '@velaros-ai/ui/primitives/layout/Tabs'

import { ModelSettingsSection } from '@/components/settings/ModelSettingsSection'
import { PermissionsSettingsSection } from '@/components/settings/sections/PermissionsSettingsSection'
import { PreferencesSettingsSection } from '@/components/settings/sections/PreferencesSettingsSection'
import { DesktopPage } from '@/components/shell/DesktopPage'
import {
  RenderErrorBoundary,
  renderErrorSelfHealPort,
} from '@/components/shell/RenderErrorBoundary'
import { BrowserPreferencesSettingsSection } from '@/features/browser/BrowserPreferencesSettingsSection'
import { FeatureSettingsSection } from '@/features/features/FeatureSettingsSection'
import { MemorySettingsSection } from '@/features/memory/MemorySettingsSection'
import {
  type SettingsFocusTarget,
  type SettingsTab,
  useSettingsPageModel,
} from '@/hooks/settings/useSettingsPageModel'
import { useI18n } from '@/i18n/core/I18nContext'
import { SettingsTabRouteDefinitions } from '@/pages/registry/settingsRouteContract'
import styles from '@/styles/pages/SettingsPage.module.css'

export type { SettingsFocusTarget, SettingsTab } from '@/hooks/settings/useSettingsPageModel'

const compactContentWidth = 640
const sectionIcons = {
  preferences: SlidersHorizontalIcon,
  permissions: ShieldCheckIcon,
  model: CpuIcon,
  memory: BrainIcon,
  features: PuzzlePieceIcon,
}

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
    case 'features':
      return <FeatureSettingsSection />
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
  const layoutRef = useRef<HTMLDivElement>(null)
  const size = useSize(layoutRef)
  const compact = size && size.width <= compactContentWidth

  return (
    <DesktopPage title={t('settings.title')} scroll="content">
      <Tabs
        ref={layoutRef}
        className={styles.layout}
        orientation={compact ? 'horizontal' : 'vertical'}
        value={model.activeTab}
        onValueChange={(value) => model.setActiveTab(value as SettingsTab)}
      >
        <TabsList
          className={styles.navigation}
          aria-label={t('settings.title')}
          data-tour-id="settings-navigation"
        >
          {SettingsTabRouteDefinitions.map(({ value, labelKey }) => {
            const Icon = sectionIcons[value]
            return (
              <TabsTrigger
                className={styles.item}
                key={value}
                value={value}
                data-tour-id={`settings-tab-${value}`}
              >
                <Icon size={16} aria-hidden="true" />
                {t(labelKey)}
              </TabsTrigger>
            )
          })}
        </TabsList>
        {SettingsTabRouteDefinitions.map(({ value, labelKey }) => (
          <TabsContent className={styles.detail} key={value} value={value}>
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
      </Tabs>
    </DesktopPage>
  )
}

export default SettingsPage
