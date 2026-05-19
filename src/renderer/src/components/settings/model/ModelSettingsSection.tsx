import type { ReactElement, RefObject } from 'react'

import { SettingsSection } from '@velaros/ui-velar'

import {
  EmbeddingModelSettingsCard,
  ModelProviderConfigCard,
  ModelSettingsStatusBlock,
  TeamExecutionBudgetCard,
  TeamModelConfigImportCard,
} from '@components/business/model'
import { useModelSettings } from '@hooks/settings/model/useModelSettings'
import { useI18n } from '@/i18n'

interface ModelSettingsSectionProps {
  providerCardRef?: RefObject<Nullable<HTMLDivElement>>
}

export function ModelSettingsSection({ providerCardRef }: ModelSettingsSectionProps): ReactElement {
  const { t } = useI18n()
  const { providerCard, embeddingCard, teamExecutionBudget, teamConfigImport, footer } =
    useModelSettings()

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
          adapterProviderIdLabel: t('settings.adapterProviderIdLabel'),
          adapterProviderIdHint: t('settings.adapterProviderIdHint'),
          adapterFileLabel: t('settings.adapterFileLabel'),
          adapterFileHint: t('settings.adapterFileHint'),
          adapterUploadLabel: t('settings.adapterUploadLabel'),
          adapterDownloadTemplateLabel: t('settings.adapterDownloadTemplateLabel'),
          adapterFileMissingLabel: t('settings.adapterFileMissingLabel'),
          validationValidLabel: t('settings.providerValidationValid'),
          validationInvalidLabel: t('settings.providerValidationInvalid'),
        }}
      />

      <EmbeddingModelSettingsCard {...embeddingCard} />

      <TeamExecutionBudgetCard {...teamExecutionBudget} />

      {teamConfigImport && <TeamModelConfigImportCard {...teamConfigImport} />}

      <ModelSettingsStatusBlock
        compatibilityNote={providerCard.compatibilityNote}
        saveState={footer.saveState}
        errorMessage={footer.error?.message}
      />
    </SettingsSection>
  )
}
