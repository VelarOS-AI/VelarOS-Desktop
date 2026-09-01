import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import { Select } from '@velaros-ai/ui/primitives/forms/Select'
import { Switch } from '@velaros-ai/ui/primitives/forms/Switch'
import { TextSelect } from '@velaros-ai/ui/primitives/forms/TextSelect'
import { SettingsCard, SettingsRow, SettingsSection } from '@velaros-ai/ui/product/layout/Settings'
import type { ReactElement } from 'react'

import type { EmbeddingProviderTarget } from '@velaros/ipc'

import { useAppConfig } from '@hooks/app/provider/AppConfigProvider'
import { useI18n } from '@/i18n'

import { useEmbeddingSettings } from './useEmbeddingSettings'

/** LanceDB 插件启用后注册的向量索引设置。 */
export function MemoryEmbeddingSettingsSection(): ReactElement {
  const { t } = useI18n()
  const memoryEnabled = useAppConfig().memory.config.enabled
  const embedding = useEmbeddingSettings()

  return (
    <SettingsSection
      title={t('settings.memoryEmbeddingTitle')}
      description={t('settings.memoryEmbeddingDescription')}
    >
      <SettingsCard>
        <SettingsRow
          title={t('settings.memoryEmbeddingEnabledLabel')}
          description={t('settings.memoryEmbeddingEnabledHint')}
        >
          <Switch
            size="sm"
            checked={embedding.enabled}
            disabled={!memoryEnabled}
            onCheckedChange={embedding.setEnabled}
          />
        </SettingsRow>
        <SettingsRow
          title={t('settings.memoryEmbeddingProviderLabel')}
          description={t('settings.memoryEmbeddingProviderHint')}
          control="md"
        >
          <Select<EmbeddingProviderTarget>
            size="sm"
            value={embedding.provider}
            disabled={!memoryEnabled || !embedding.enabled}
            options={[
              {
                value: 'auto',
                label: t('settings.memoryEmbeddingProviderAuto'),
                description: t('settings.memoryEmbeddingProviderAutoHint'),
              },
              ...embedding.providerOptions.map((option) =>
                option.value === 'openai-compatible-gateway'
                  ? { ...option, label: t('settings.memoryEmbeddingProviderCustom') }
                  : option
              ),
            ]}
            onChange={embedding.setProvider}
          />
        </SettingsRow>
        {embedding.provider !== 'auto' && embedding.provider !== 'chat-config' && (
          <>
            <SettingsRow
              title={t('settings.memoryEmbeddingApiKeyLabel')}
              description={
                embedding.apiKeyOptional
                  ? t('settings.memoryEmbeddingApiKeyOptionalHint')
                  : t('settings.memoryEmbeddingApiKeyHint')
              }
              control="md"
            >
              <Input
                size="sm"
                type="password"
                value={embedding.apiKey}
                disabled={!memoryEnabled || !embedding.enabled}
                onChange={(event) => embedding.setApiKey(event.target.value)}
                onBlur={embedding.commitApiKey}
              />
            </SettingsRow>
            {embedding.baseURLConfigurable && (
              <SettingsRow
                title={t('settings.memoryEmbeddingBaseURLLabel')}
                description={t('settings.memoryEmbeddingBaseURLHint')}
                control="md"
              >
                <Input
                  size="sm"
                  value={embedding.baseURL}
                  disabled={!memoryEnabled || !embedding.enabled}
                  onChange={(event) => embedding.setBaseURL(event.target.value)}
                  onBlur={embedding.commitBaseURL}
                />
              </SettingsRow>
            )}
          </>
        )}
        <SettingsRow
          title={t('settings.memoryEmbeddingModelLabel')}
          description={t('settings.memoryEmbeddingModelHint')}
          control="md"
        >
          <TextSelect
            label={t('settings.memoryEmbeddingModelLabel')}
            placeholder={t('settings.memoryEmbeddingModelAuto')}
            value={embedding.modelDraft}
            options={embedding.modelOptions}
            loading={embedding.catalogLoading}
            disabled={!memoryEnabled || !embedding.enabled}
            onOpen={embedding.loadModels}
            onChange={embedding.setModelDraft}
            onCommit={embedding.commitModel}
          />
        </SettingsRow>
      </SettingsCard>
    </SettingsSection>
  )
}
