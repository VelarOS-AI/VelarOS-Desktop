import { BrainIcon } from '@phosphor-icons/react/dist/csr/Brain'
import { CaretDoubleLeftIcon } from '@phosphor-icons/react/dist/csr/CaretDoubleLeft'
import { CaretDoubleRightIcon } from '@phosphor-icons/react/dist/csr/CaretDoubleRight'
import { CpuIcon } from '@phosphor-icons/react/dist/csr/Cpu'
import { PuzzlePieceIcon } from '@phosphor-icons/react/dist/csr/PuzzlePiece'
import { ShieldCheckIcon } from '@phosphor-icons/react/dist/csr/ShieldCheck'
import { SlidersHorizontalIcon } from '@phosphor-icons/react/dist/csr/SlidersHorizontal'
import { useBoolean, useSize } from 'ahooks'
import {
  lazy,
  Suspense,
  type ReactElement,
  type RefObject,
  useId,
  useLayoutEffect,
  useRef,
} from 'react'

import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@velaros-ai/ui/primitives/layout/Tabs'

import { ModelSettingsSection } from '@/components/settings/ModelSettingsSection'
import { PermissionsSettingsSection } from '@/components/settings/sections/PermissionsSettingsSection'
import { PreferencesSettingsSection } from '@/components/settings/sections/PreferencesSettingsSection'
import { DesktopPage } from '@/components/shell/DesktopPage'
import {
  RenderErrorBoundary,
  renderErrorSelfHealPort,
} from '@/components/shell/RenderErrorBoundary'
import type { PageRouteContext } from '@/pages/registry/pageTypes'
import { FeatureView } from '@/features/features/FeatureView'
import { FeatureSettingsSection } from '@/features/features/FeatureSettingsSection'
import { DesktopFeatureIds, hasEnabledFeature } from '@/features/features/featureAvailability'
import { useFeatureCatalog } from '@/features/features/useFeatureCatalog'
import { type SettingsTab, useSettingsPageModel } from '@/hooks/settings/useSettingsPageModel'
import { useI18n } from '@/i18n/core/I18nContext'
import { isSettingsTab, SettingsTabRouteDefinitions } from '@/pages/registry/settingsRouteContract'
import styles from '@/styles/pages/SettingsPage.module.css'

export type { SettingsFocusTarget, SettingsTab } from '@/hooks/settings/useSettingsPageModel'

const BrowserPreferencesSettingsSection = lazy(() =>
  import('@/features/browser/BrowserPreferencesSettingsSection').then(
    ({ BrowserPreferencesSettingsSection }) => ({ default: BrowserPreferencesSettingsSection })
  )
)
const MemorySettingsSection = lazy(() =>
  import('@/features/memory/MemorySettingsSection').then((module) => ({
    default: module.MemorySettingsSection,
  }))
)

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
  providerCardRef: RefObject<Nullable<HTMLDivElement>>,
  { browserEnabled, peopleEnabled }: { browserEnabled: boolean; peopleEnabled: boolean }
): ReactElement {
  switch (tab) {
    case 'preferences':
      return (
        <>
          <PreferencesSettingsSection />
          {browserEnabled && <BrowserPreferencesSettingsSection />}
        </>
      )
    case 'permissions':
      return <PermissionsSettingsSection />
    case 'model':
      return <ModelSettingsSection providerCardRef={providerCardRef} />
    case 'features':
      return <FeatureSettingsSection />
    case 'memory':
      return <MemorySettingsSection peopleEnabled={peopleEnabled} />
  }
}

function SettingsPage({
  requestedTab,
  requestedFocus,
  requestedKey = 0,
  featurePages = [],
  activeFeaturePage,
  onSelectTab,
}: PageRouteContext['settings']): ReactElement {
  const { t } = useI18n()
  const catalog = useFeatureCatalog()
  const browserEnabled = hasEnabledFeature(catalog.features, DesktopFeatureIds.browser)
  const peopleEnabled = hasEnabledFeature(catalog.features, DesktopFeatureIds.people)
  const memoryEnabled = hasEnabledFeature(catalog.features, DesktopFeatureIds.memory)
  const tabs = SettingsTabRouteDefinitions.filter(
    ({ value }) => value !== 'memory' || memoryEnabled
  )
  const model = useSettingsPageModel({
    requestedFocus,
    requestedKey,
    requestedTab,
    memoryEnabled,
    catalogLoading: catalog.loading,
  })
  const activeTab = activeFeaturePage?.path ?? model.activeTab
  const navigationItems = [
    ...tabs.map(({ value, labelKey }) => ({
      value,
      label: t(labelKey),
      Icon: sectionIcons[value],
    })),
    ...featurePages.map(({ path, label }) => ({ value: path, label, Icon: PuzzlePieceIcon })),
  ]
  const selectTab = (value: string) => {
    if (isSettingsTab(value)) {
      if (activeFeaturePage) onSelectTab?.(value)
      else model.setActiveTab(value)
      return
    }
    const page = featurePages.find(({ path }) => path === value)
    if (page) onSelectTab?.(page.path)
  }
  const layoutRef = useRef<HTMLDivElement>(null)
  const size = useSize(layoutRef)
  const compact = size && size.width <= compactContentWidth
  const [collapsed, { toggle }] = useBoolean(true)
  const iconOnly = !compact && collapsed
  const navId = useId()
  const navRef = useRef<HTMLDivElement>(null)
  const selectedItemRef = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    const list = navRef.current
    if (!compact || !list) return
    // 每次按当前语言的完整标签测量，放宽窗口时也能恢复文字。
    list.removeAttribute('data-icons-only')
    list.toggleAttribute('data-icons-only', list.scrollWidth > list.clientWidth)
    selectedItemRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [compact, activeTab, size?.width, t, navigationItems.length])
  const toggleLabel = t(collapsed ? 'settings.expandNavigation' : 'settings.collapseNavigation')
  const ToggleIcon = collapsed ? CaretDoubleRightIcon : CaretDoubleLeftIcon
  const navigation = (
    <div className={styles.rail}>
      <TabsList
        id={navId}
        ref={navRef}
        className={styles.navigation}
        aria-label={t('settings.title')}
        data-tour-id="settings-navigation"
      >
        {navigationItems.map(({ value, label, Icon }) => {
          return (
            <TabsTrigger
              className={styles.item}
              key={value}
              value={value}
              ref={value === activeTab ? selectedItemRef : undefined}
              data-tour-id={isSettingsTab(value) ? `settings-tab-${value}` : undefined}
              aria-label={label}
              title={compact || iconOnly ? label : undefined}
            >
              <Icon
                size={17}
                weight={value === activeTab ? 'fill' : 'regular'}
                aria-hidden="true"
              />
              {!iconOnly && <span className={styles.label}>{label}</span>}
            </TabsTrigger>
          )
        })}
      </TabsList>
      {!compact && (
        <Button
          className={styles.toggle}
          type="button"
          size="sm"
          variant="ghost"
          aria-expanded={!collapsed}
          aria-controls={navId}
          aria-label={toggleLabel}
          title={toggleLabel}
          onClick={toggle}
        >
          <ToggleIcon size={16} aria-hidden="true" />
          {!collapsed && toggleLabel}
        </Button>
      )}
    </div>
  )

  return (
    <Tabs
      className={styles.root}
      orientation={compact ? 'horizontal' : 'vertical'}
      value={activeTab}
      onValueChange={selectTab}
    >
      <DesktopPage
        title={t('settings.title')}
        description={t('settings.description')}
        action={compact ? navigation : undefined}
        inlineAction={compact}
        scroll="content"
      >
        <div className={styles.layout} ref={layoutRef} data-collapsed={iconOnly || undefined}>
          {!compact && navigation}
          {tabs.map(({ value, labelKey }) => (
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
                {activeTab === value && (
                  <Suspense fallback={null}>
                    {renderSettingsTab(value, model.providerCardRef, {
                      browserEnabled,
                      peopleEnabled,
                    })}
                  </Suspense>
                )}
              </RenderErrorBoundary>
            </TabsContent>
          ))}
          {activeFeaturePage && (
            <TabsContent
              className={styles.detail}
              key={activeFeaturePage.path}
              value={activeFeaturePage.path}
            >
              <FeatureView src={activeFeaturePage.src} label={activeFeaturePage.label} />
            </TabsContent>
          )}
        </div>
      </DesktopPage>
    </Tabs>
  )
}

export default SettingsPage
