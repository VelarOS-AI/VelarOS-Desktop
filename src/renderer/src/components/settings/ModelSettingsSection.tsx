import type { ReactElement, RefObject } from 'react'

import { SettingsCard, SettingsRow, SettingsSection } from '@velaros-ai/ui/product/layout/Settings'

import { readUserFacingErrorMessage } from '@shared/UserFacingError'
import { AuxiliaryModelSettingsCard } from '@/components/business/model/AuxiliaryModelSettingsCard'
import { ModelApiKeyField } from '@/components/business/model/ModelApiKeyField'
import { ModelProviderConfigCard } from '@/components/business/model/ModelProviderConfigCard'
import { ModelSettingsStatusBlock } from '@/components/business/model/ModelSettingsStatusBlock'
import { AppConfigStatus } from '@/components/settings/AppConfigStatus'
import { useModelSettings } from '@/hooks/settings/model/useModelSettings'
import { useTavilyKeySettings } from '@/hooks/settings/model/useTavilyKeySettings'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { useI18n } from '@/i18n/core/I18nContext'

interface ModelSettingsSectionProps {
  providerCardRef?: RefObject<Nullable<HTMLDivElement>>
}

const TavilyApiKeyMaxLength = 512

export function ModelSettingsSection({ providerCardRef }: ModelSettingsSectionProps): ReactElement {
  const { t, locale } = useI18n()
  const { providerCard, auxiliaryCard, footer } = useModelSettings()
  const tavilyKey = useTavilyKeySettings()
  const tavilyKeyLabel = t('settings.tavilyApiKeyLabel')
  const tavilyKeyDraft = tavilyKey.value.trim()
  const canRemoveTavilyKey = tavilyKey.isConfigured && !tavilyKey.value
  const tavilyActionLabel = canRemoveTavilyKey
    ? 'settings.tavilyApiKeyRemove'
    : tavilyKey.isSaving
      ? 'settings.providerValidationCheckingAction'
      : 'settings.providerValidationAction'
  const tavilyErrorMessage = tavilyKey.error
    ? readUserFacingErrorMessage(tavilyKey.error)
      ? translateAppErrorMessage(locale, tavilyKey.error)
      : t('settings.tavilyApiKeyError')
    : null
  const tavilyKeyStatus = tavilyKey.isVerified
    ? { isValid: true, label: t('settings.providerValidationValid') }
    : tavilyKey.error?.code === 'AUTH'
      ? { isValid: false, label: t('errors.tavily.invalidApiKey') }
      : undefined

  return (
    <SettingsSection title={t('settings.tabModel')}>
      <AppConfigStatus status={footer.configStatus} showSaving={false} />
      <ModelProviderConfigCard
        cardRef={providerCardRef}
        control={providerCard.control}
        copy={{
          providerLabel: t('settings.providerLabel'),
          providerHint: t('settings.providerHint'),
          apiKeyLabel: t('settings.apiKeyLabel'),
          baseUrlLabel: t('settings.baseUrlLabel'),
          baseUrlHint: t('settings.baseUrlHint'),
          validationValidLabel: t('settings.providerValidationValid'),
          validationInvalidLabel: t('settings.providerValidationInvalid'),
        }}
      />

      <SettingsCard>
        <SettingsRow
          title={tavilyKeyLabel}
          description={t('settings.tavilyApiKeyHint')}
          control="md"
        >
          <ModelApiKeyField
            label={tavilyKeyLabel}
            placeholder={
              tavilyKey.isVerified
                ? t('settings.providerValidationVerified')
                : tavilyKey.isConfigured
                  ? t('settings.tavilyApiKeyConfigured')
                  : tavilyKeyLabel
            }
            value={tavilyKey.value}
            disabled={!tavilyKey.canEdit}
            maxLength={TavilyApiKeyMaxLength}
            onChange={tavilyKey.setValue}
            status={tavilyKeyStatus}
            action={{
              label: t(tavilyActionLabel),
              disabled: !tavilyKey.canEdit || (!canRemoveTavilyKey && !tavilyKeyDraft),
              variant: canRemoveTavilyKey ? 'outline' : 'secondary',
              onClick: () => tavilyKey.save(tavilyKeyDraft),
            }}
          />
        </SettingsRow>
      </SettingsCard>
      {tavilyErrorMessage && <ModelSettingsStatusBlock errorMessage={tavilyErrorMessage} />}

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
