import { SettingsSection } from '@velaros-ai/ui/product/layout/Settings'
import type { ReactElement, RefObject } from 'react'

import {
  AuxiliaryModelSettingsCard,
  ModelProviderConfigCard,
  ModelSettingsStatusBlock,
} from '@components/business/model'
import { useModelSettings } from '@hooks/settings/model/useModelSettings'
import { useI18n } from '@/i18n'


interface ModelSettingsSectionProps {
  providerCardRef?: RefObject<Nullable<HTMLDivElement>>
}

export function ModelSettingsSection({ providerCardRef }: ModelSettingsSectionProps): ReactElement {
  const { t } = useI18n()
  const { providerCard, auxiliaryCard, footer } = useModelSettings()

  return (
    <SettingsSection title={t('settings.tabModel')}>
      <ModelProviderConfigCard
        cardRef={providerCardRef}
        control={providerCard.control}
        copy={{
          providerLabel: t('settings.providerLabel'),
          providerHint: t('settings.providerHint'),
          apiKeyLabel: t('settings.apiKeyLabel'),
          baseUrlLabel: t('settings.baseUrlLabel'),
          baseUrlHint: t('settings.baseUrlHint'),
          modelLabel: t('settings.modelLabel'),
          modelHint: t('settings.modelHint'),
          validationValidLabel: t('settings.providerValidationValid'),
          validationInvalidLabel: t('settings.providerValidationInvalid'),
        }}
      />

      <SettingsSection
        title={t('settings.modelGroupAuxiliary')}
        description={t('settings.modelGroupAuxiliaryHint')}
      >
        <AuxiliaryModelSettingsCard {...auxiliaryCard} />
      </SettingsSection>

      <ModelSettingsStatusBlock
        compatibilityNote={providerCard.compatibilityNote}
        saveState={footer.saveState}
        errorMessage={footer.error?.message}
      />
    </SettingsSection>
  )
}
