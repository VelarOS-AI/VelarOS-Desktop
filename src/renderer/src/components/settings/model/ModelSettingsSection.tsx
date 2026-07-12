import type { ReactElement, RefObject } from 'react'

import { SettingsSection } from '@velaros/ui/product/layout/Settings'

import {
  AuxiliaryModelSettingsCard,
  ContextSummarizerModelSettingsRows,
  EmbeddingModelSettingsCard,
  ModelProviderConfigCard,
  ModelSettingsStatusBlock,
  TeamModelConfigImportCard,
} from '@components/business/model'
import { useModelSettings } from '@hooks/settings/model/useModelSettings'
import { useI18n } from '@/i18n'

interface ModelSettingsSectionProps {
  providerCardRef?: RefObject<Nullable<HTMLDivElement>>
}

export function ModelSettingsSection({ providerCardRef }: ModelSettingsSectionProps): ReactElement {
  const { t } = useI18n()
  const {
    providerCard,
    managedByCloud,
    embeddingCard,
    summarizerCard,
    memoryCard,
    auxiliaryCard,
    teamConfigImport,
    footer,
  } = useModelSettings()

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

      {!managedByCloud && (
        <SettingsSection
          title={t('settings.modelGroupVector')}
          description={t('settings.modelGroupVectorHint')}
        >
          <EmbeddingModelSettingsCard {...embeddingCard} />
        </SettingsSection>
      )}

      {!managedByCloud && (
        <SettingsSection
          title={t('settings.modelGroupMemory')}
          description={t('settings.modelGroupMemoryHint')}
        >
          <AuxiliaryModelSettingsCard {...memoryCard} />
        </SettingsSection>
      )}

      {!managedByCloud && (
        <SettingsSection
          title={t('settings.modelGroupAuxiliary')}
          description={t('settings.modelGroupAuxiliaryHint')}
        >
          <AuxiliaryModelSettingsCard
            {...auxiliaryCard}
            leadingContent={<ContextSummarizerModelSettingsRows {...summarizerCard} />}
          />
        </SettingsSection>
      )}

      {teamConfigImport && <TeamModelConfigImportCard {...teamConfigImport} />}

      <ModelSettingsStatusBlock
        compatibilityNote={providerCard.compatibilityNote}
        saveState={footer.saveState}
        errorMessage={footer.error?.message}
      />
    </SettingsSection>
  )
}
