import type { ReactElement } from 'react'

import { Button } from '@velaros/ui/primitives/buttons/Button'
import { Input } from '@velaros/ui/primitives/forms/Input'
import { Select } from '@velaros/ui/primitives/forms/Select'
import { Switch } from '@velaros/ui/primitives/forms/Switch'
import { SettingsCard, SettingsRow, SettingsSection } from '@velaros/ui/product/layout/Settings'

import { useRealtimeAudioSettings } from '@hooks/settings/model/useRealtimeAudioSettings'
import { useI18n } from '@/i18n'

export function RealtimeAudioSettingsCard(): ReactElement {
  const { t } = useI18n()
  const model = useRealtimeAudioSettings()
  const profile = model.activeProfile
  const stateMessage =
    model.message === 'saved'
      ? t('settings.realtimeAudioSaved')
      : model.message === 'cleared'
        ? t('settings.realtimeAudioKeyCleared')
        : model.message

  return (
    <SettingsSection
      title={t('settings.realtimeAudioTitle')}
      description={t('settings.realtimeAudioDescription')}
    >
      <SettingsCard>
        <SettingsRow
          title={t('settings.realtimeAudioProvider')}
          description={
            model.config.provider === 'velar'
              ? t('settings.realtimeAudioVelarHint')
              : t('settings.realtimeAudioDirectProviderHint')
          }
        >
          <Select
            size="sm"
            value={model.config.provider}
            disabled={model.loading}
            options={[
              { label: t('settings.realtimeAudioProviderVelar'), value: 'velar' },
              { label: 'OpenAI', value: 'openai' },
              { label: 'Google Gemini', value: 'google' },
            ]}
            onChange={model.setProvider}
          />
        </SettingsRow>

        <SettingsRow
          title={t('settings.realtimeAudioEnabled')}
          description={t('settings.realtimeAudioEnabledHint')}
        >
          <Switch
            size="sm"
            checked={model.config.enabled}
            disabled={model.loading}
            onCheckedChange={model.setEnabled}
          />
        </SettingsRow>

        {profile && (
          <>
            <SettingsRow
              title={t('settings.realtimeAudioApiKey')}
              description={t(
                model.apiKeyConfigured
                  ? 'settings.realtimeAudioApiKeyConfiguredHint'
                  : 'settings.realtimeAudioApiKeyHint'
              )}
            >
              <Input
                size="sm"
                type="password"
                value={model.apiKey}
                disabled={model.loading}
                placeholder={
                  model.apiKeyConfigured
                    ? t('settings.realtimeAudioApiKeyConfiguredPlaceholder')
                    : model.config.provider === 'openai'
                      ? 'sk-proj-…'
                      : 'AIza…'
                }
                onChange={(event) => model.setAPIKey(event.target.value)}
              />
            </SettingsRow>

            <SettingsRow
              title={t('settings.realtimeAudioBaseUrl')}
              description={t('settings.realtimeAudioBaseUrlHint')}
            >
              <Input
                size="sm"
                value={profile.baseURL}
                disabled={model.loading}
                onChange={(event) => model.setProviderConfig({ baseURL: event.target.value })}
              />
            </SettingsRow>

            <SettingsRow
              title={t('settings.realtimeAudioModel')}
              description={t('settings.realtimeAudioModelHint')}
            >
              <Input
                size="sm"
                value={profile.model}
                disabled={model.loading}
                onChange={(event) => model.setProviderConfig({ model: event.target.value })}
              />
            </SettingsRow>

            <SettingsRow
              title={t('settings.realtimeAudioVoice')}
              description={t('settings.realtimeAudioVoiceHint')}
            >
              <Input
                size="sm"
                value={profile.voice}
                disabled={model.loading}
                onChange={(event) => model.setProviderConfig({ voice: event.target.value })}
              />
            </SettingsRow>

            <SettingsRow
              title={t('settings.realtimeAudioReasoning')}
              description={t('settings.realtimeAudioReasoningHint')}
            >
              <Select
                size="sm"
                value={profile.reasoningEffort}
                disabled={model.loading}
                options={[
                  { label: t('settings.realtimeAudioReasoningLow'), value: 'low' },
                  { label: t('settings.realtimeAudioReasoningMedium'), value: 'medium' },
                  { label: t('settings.realtimeAudioReasoningHigh'), value: 'high' },
                ]}
                onChange={(reasoningEffort) => model.setProviderConfig({ reasoningEffort })}
              />
            </SettingsRow>
          </>
        )}

        <SettingsRow title={stateMessage || t('settings.realtimeAudioNotSaved')}>
          <div className="flex items-center gap-2">
            {profile && model.apiKeyConfigured && (
              <Button
                size="sm"
                variant="ghost"
                disabled={model.saving}
                onClick={() => void model.clearAPIKey()}
              >
                {t('settings.realtimeAudioClearKey')}
              </Button>
            )}
            <Button
              size="sm"
              disabled={model.loading || model.saving}
              onClick={() => void model.save()}
            >
              {model.saving ? t('settings.realtimeAudioSaving') : t('settings.realtimeAudioSave')}
            </Button>
          </div>
        </SettingsRow>
      </SettingsCard>
    </SettingsSection>
  )
}
