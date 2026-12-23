import type { ReactElement, RefObject } from 'react'

import { SettingsSection } from '@velaros-ai/ui/product/layout/Settings'

import { AuxiliaryModelSettingsCard } from '@/components/business/model/AuxiliaryModelSettingsCard'
import { ModelProviderConfigCard } from '@/components/business/model/ModelProviderConfigCard'
import { ModelSettingsStatusBlock } from '@/components/business/model/ModelSettingsStatusBlock'
import { AppConfigStatus } from '@/components/settings/AppConfigStatus'
import { WebSearchSettingsCard } from '@/components/settings/WebSearchSettingsCard'
import { useModelSettings } from '@/hooks/settings/model/useModelSettings'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { useI18n } from '@/i18n/core/I18nContext'

interface ModelSettingsSectionProps {
  providerCardRef?: RefObject<Nullable<HTMLDivElement>>
}

export function ModelSettingsSection({ providerCardRef }: ModelSettingsSectionProps): ReactElement {
  const { t, locale } = useI18n()
  const { providerCard, auxiliaryCard, footer } = useModelSettings()

  return (
    <SettingsSection title={t('settings.tabModel')}>
      <AppConfigStatus status={footer.configStatus} showSaving={false} />
      <ModelProviderConfigCard
        cardRef={providerCardRef}
        control={providerCard.control}
        copy={{
          providerLabel: t('settings.providerLabel'),
          revealFileLabel: t('settings.revealModelSettingsFile'),
          providerHint: t('settings.providerHint'),
          apiKeyLabel: t('settings.apiKeyLabel'),
          baseUrlLabel: t('settings.baseUrlLabel'),
          baseUrlHint: t('settings.baseUrlHint'),
          validationValidLabel: t('settings.providerValidationValid'),
          validationInvalidLabel: t('settings.providerValidationInvalid'),
        }}
      />

      <WebSearchSettingsCard />

      <SettingsSection
        title={t('settings.modelGroupAuxiliary')}
        description={t('settings.modelGroupAuxiliaryHint')}
      >
        <AuxiliaryModelSettingsCard {...auxiliaryCard} />
      </SettingsSection>

      <ModelSettingsStatusBlock
        errorMessage={footer.error && translateAppErrorMessage(locale, footer.error)}
      />
    </SettingsSection>
  )
}
