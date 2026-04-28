import type { ReactElement, RefObject } from 'react'
import { MaxExecutionStepCount, MinExecutionStepCount } from '@shared/constants/steps'
import type { AgentExperienceMode } from '@shared/types'
import {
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
    openRouter,
    setAgentExperienceMode,
    setMaxSteps,
    setOpenRouterConfig,
  } = useSystemConfig()
  const { providerCard, footer } = useModelSettings()

  const agentExperienceOptions = [
    { value: 'team-agent' as const, label: t('settings.agentExperienceTeam') },
    { value: 'direct-model' as const, label: t('settings.agentExperienceDirect') },
  ] satisfies Array<{ value: AgentExperienceMode; label: string }>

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
