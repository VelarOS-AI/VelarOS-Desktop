import { useEffect, type ReactElement, type RefObject } from 'react'
import { DevOnlyGatewayProviderEnabled } from '@shared/constants/features'
import { MaxExecutionStepCount, MinExecutionStepCount } from '@shared/constants/steps'
import type { AgentExperienceMode } from '@shared/types'
import {
  Input,
  NumberInput,
  Select,
  SettingsCard,
  SettingsRow,
  SettingsSection,
  Switch,
} from '@/components/ui'
import { useSystemConfig } from '@/hooks/app/AppConfigProvider'
import { useModelSettings } from '@/hooks/settings/useModelSettings'
import { useI18n } from '@/i18n'
import styles from '@/styles/SettingsPage.module.css'
import { ModelProviderSettingsCard } from './ModelProviderSettingsCard'
import { TeamModelMatrixSettingsCard } from './TeamModelMatrixSettingsCard'

interface ModelSettingsSectionProps {
  providerCardRef?: RefObject<HTMLDivElement | null>
}

export function ModelSettingsSection({ providerCardRef }: ModelSettingsSectionProps): ReactElement {
  const { t } = useI18n()
  const {
    agentExperienceMode,
    maxSteps,
    memoryEmbedding,
    openRouter,
    setAgentExperienceMode,
    setMaxSteps,
    setMemoryEmbeddingConfig,
    setOpenRouterConfig,
  } = useSystemConfig()
  const { providerCard, footer } = useModelSettings()
  const isDevOnlyGatewayProvider =
    DevOnlyGatewayProviderEnabled && providerCard.control.provider.value === 'airjelly'

  const agentExperienceOptions = [
    { value: 'team-agent' as const, label: t('settings.agentExperienceTeam') },
    { value: 'direct-model' as const, label: t('settings.agentExperienceDirect') },
  ] satisfies Array<{ value: AgentExperienceMode; label: string }>
  const embeddingProviderOptions = [
    {
      value: 'auto',
      label: t('settings.embeddingProviderAuto'),
      description: t('settings.embeddingProviderAutoHint'),
    },
  ] satisfies Array<{ value: 'auto'; label: string; description?: string }>

  useEffect(() => {
    if (memoryEmbedding.provider !== 'auto') {
      void setMemoryEmbeddingConfig({ provider: 'auto' })
    }
  }, [memoryEmbedding.provider, setMemoryEmbeddingConfig])

  return (
    <SettingsSection title={t('settings.tabModel')}>
      <SettingsCard>
        <SettingsRow
          title={t('settings.agentExperienceLabel')}
          description={t('settings.agentExperienceHint')}
        >
          <Select
            className={styles.selectControl}
            size="sm"
            value={agentExperienceMode}
            options={agentExperienceOptions}
            onChange={(value) => {
              void setAgentExperienceMode(value)
            }}
          />
        </SettingsRow>

        {agentExperienceMode === 'direct-model' && (
          <SettingsRow title={t('settings.maxStepsLabel')} description={t('settings.maxStepsHint')}>
            <NumberInput
              className={styles.inputControl}
              size="sm"
              min={MinExecutionStepCount}
              max={MaxExecutionStepCount}
              value={maxSteps}
              onChange={(value) => {
                void setMaxSteps(value)
              }}
            />
          </SettingsRow>
        )}
      </SettingsCard>

      <ModelProviderSettingsCard cardRef={providerCardRef} control={providerCard.control} />

      <SettingsCard>
        <SettingsRow
          title={t('settings.embeddingProviderLabel')}
          description={t('settings.embeddingProviderHint')}
        >
          <Select
            className={styles.selectControl}
            size="sm"
            value="auto"
            options={embeddingProviderOptions}
            disabled
            onChange={(provider) => {
              void setMemoryEmbeddingConfig({ provider })
            }}
          />
        </SettingsRow>

        <SettingsRow
          title={t('settings.embeddingModelLabel')}
          description={t('settings.embeddingModelHint')}
        >
          <Input
            className={styles.inputControl}
            size="sm"
            value={isDevOnlyGatewayProvider ? '' : memoryEmbedding.model}
            disabled={isDevOnlyGatewayProvider}
            placeholder={t('settings.embeddingModelPlaceholder')}
            onChange={(event) => {
              void setMemoryEmbeddingConfig({ model: event.target.value })
            }}
          />
        </SettingsRow>
      </SettingsCard>

      <SettingsCard>
        <SettingsRow
          title={t('settings.openRouterFreeDebugLabel')}
          description={t('settings.openRouterFreeDebugHint')}
        >
          <Switch
            size="sm"
            checked={openRouter.useFreeModelsForDebug}
            onCheckedChange={(checked) => {
              void setOpenRouterConfig({ useFreeModelsForDebug: checked })
            }}
          />
        </SettingsRow>
      </SettingsCard>

      {agentExperienceMode === 'team-agent' && <TeamModelMatrixSettingsCard />}

      {!!providerCard.compatibilityNote && (
        <p className={styles.note}>{providerCard.compatibilityNote}</p>
      )}

      <div className={styles.footer}>
        <div className={styles.feedback}>
          {footer.saveState.status === 'saving' && (
            <div className={styles.feedbackSaving}>{footer.saveState.message}</div>
          )}
          {footer.saveState.status === 'error' && (
            <div className={styles.feedbackError}>
              {footer.saveState.message ?? footer.error?.message}
            </div>
          )}
        </div>
      </div>
    </SettingsSection>
  )
}
