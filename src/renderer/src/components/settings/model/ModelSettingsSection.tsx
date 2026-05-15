import type { ReactElement, RefObject } from 'react'

import { Input, NumberInput, Select } from '@velaros/ui-foundation'
import { SettingsCard, SettingsRow, SettingsSection } from '@velaros/ui-velar'

import {
  ModelProviderConfigCard,
  ModelSettingsStatusBlock,
  TeamModelConfigImportCard,
} from '@components/business/model'
import { useModelSettings } from '@hooks/settings/model/useModelSettings'
import { useI18n } from '@/i18n/core/I18nProvider'

interface ModelSettingsSectionProps {
  providerCardRef?: RefObject<HTMLDivElement | null>
}

export function ModelSettingsSection({ providerCardRef }: ModelSettingsSectionProps): ReactElement {
  const { t } = useI18n()
  const { experienceCard, providerCard, embeddingCard, teamConfigImport, footer } =
    useModelSettings()

  return (
    <SettingsSection title={t('settings.tabModel')}>
      <SettingsCard>
        <SettingsRow
          title={t('settings.agentExperienceLabel')}
          description={t('settings.agentExperienceHint')}
        >
          <Select
            size="sm"
            value={experienceCard.mode}
            options={experienceCard.modeOptions}
            onChange={experienceCard.onModeChange}
          />
        </SettingsRow>

        {experienceCard.maxSteps.visible && (
          <SettingsRow title={t('settings.maxStepsLabel')} description={t('settings.maxStepsHint')}>
            <NumberInput
              size="sm"
              min={experienceCard.maxSteps.min}
              max={experienceCard.maxSteps.max}
              value={experienceCard.maxSteps.value}
              onChange={experienceCard.maxSteps.onChange}
            />
          </SettingsRow>
        )}
      </SettingsCard>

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

      <SettingsCard>
        <SettingsRow
          title={t('settings.embeddingProviderLabel')}
          description={t('settings.embeddingProviderHint')}
        >
          <Select
            size="sm"
            value={embeddingCard.provider.value}
            options={embeddingCard.provider.options}
            disabled={embeddingCard.provider.disabled}
            onChange={embeddingCard.provider.onChange}
          />
        </SettingsRow>

        <SettingsRow
          title={t('settings.embeddingModelLabel')}
          description={t('settings.embeddingModelHint')}
        >
          <Input
            size="sm"
            value={embeddingCard.model.value}
            disabled={embeddingCard.model.disabled}
            placeholder={embeddingCard.model.placeholder}
            onChange={(event) => embeddingCard.model.onChange(event.target.value)}
          />
        </SettingsRow>
      </SettingsCard>

      {teamConfigImport && <TeamModelConfigImportCard {...teamConfigImport} />}

      <ModelSettingsStatusBlock
        compatibilityNote={providerCard.compatibilityNote}
        saveState={footer.saveState}
        errorMessage={footer.error?.message}
      />
    </SettingsSection>
  )
}
