import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import { Select } from '@velaros-ai/ui/primitives/forms/Select'
import { Switch } from '@velaros-ai/ui/primitives/forms/Switch'
import { SettingsCard, SettingsRow, SettingsSection } from '@velaros-ai/ui/product/layout/Settings'
import type { ReactElement } from 'react'

import { useRealtimeAudioSettings } from '@hooks/settings/model/useRealtimeAudioSettings'
import { useI18n } from '@/i18n'

export function RealtimeAudioSettingsCard(): ReactElement {
  const { t } = useI18n()
  const model = useRealtimeAudioSettings()
  const profile = model.activeProfile

  return (
    <SettingsSection
      title={t('settings.realtimeAudioTitle')}
      description={t('settings.realtimeAudioDescription')}
    >
      <SettingsCard>
        <SettingsRow
          title={t('settings.realtimeAudioEnabled')}
          description={
            model.config.provider === 'velar'
              ? t('settings.realtimeAudioVelarHint')
              : t('settings.realtimeAudioDirectProviderHint')
          }
        >
          {/* 开关恒在最右：一行里不管还有几个附属控件，「开不开」这一位的位置都不许变。 */}
          <div className="flex items-center gap-3">
            <Select
              size="sm"
              className="min-w-40"
              value={model.config.provider}
              disabled={model.loading}
              options={[
                { label: t('settings.realtimeAudioProviderVelar'), value: 'velar' },
                { label: 'OpenAI', value: 'openai' },
                { label: 'Google Gemini', value: 'google' },
              ]}
              onChange={model.setProvider}
            />
            <Switch
              size="sm"
              aria-label={t('settings.realtimeAudioEnabled')}
              checked={model.config.enabled}
              disabled={model.loading}
              onCheckedChange={model.setEnabled}
            />
          </div>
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
              <div className="flex items-center gap-2">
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
                  onBlur={model.commitAPIKey}
                  onChange={(event) => model.setAPIKey(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') event.currentTarget.blur()
                  }}
                />
                {model.apiKeyConfigured && (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={model.loading}
                    onClick={model.clearAPIKey}
                  >
                    {t('settings.realtimeAudioClearKey')}
                  </Button>
                )}
              </div>
            </SettingsRow>

            <SettingsRow
              title={t('settings.realtimeAudioBaseUrl')}
              description={t('settings.realtimeAudioBaseUrlHint')}
              control="md"
            >
              <Input
                size="sm"
                value={profile.baseURL}
                disabled={model.loading}
                onBlur={() => model.commitProviderConfig()}
                onChange={(event) => model.setProviderConfig({ baseURL: event.target.value })}
              />
            </SettingsRow>

            <SettingsRow
              title={t('settings.realtimeAudioModel')}
              description={t('settings.realtimeAudioModelHint')}
              control="md"
            >
              <Input
                size="sm"
                value={profile.model}
                disabled={model.loading}
                onBlur={() => model.commitProviderConfig()}
                onChange={(event) => model.setProviderConfig({ model: event.target.value })}
              />
            </SettingsRow>

            <SettingsRow
              title={t('settings.realtimeAudioVoice')}
              description={t('settings.realtimeAudioVoiceHint')}
              control="md"
            >
              <Input
                size="sm"
                value={profile.voice}
                disabled={model.loading}
                onBlur={() => model.commitProviderConfig()}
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
                onChange={(reasoningEffort) => model.commitProviderConfig({ reasoningEffort })}
              />
            </SettingsRow>
          </>
        )}
      </SettingsCard>
    </SettingsSection>
  )
}
