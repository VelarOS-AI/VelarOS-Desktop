import {
  ArrowClockwiseIcon,
  ChatCircleDotsIcon,
  DownloadSimpleIcon,
  LinkSimpleIcon,
  SignInIcon,
} from '@phosphor-icons/react'
import { isEmpty } from '@velaros-ai/core'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Progress } from '@velaros-ai/ui/primitives/display/Progress'
import { BubbleTooltip } from '@velaros-ai/ui/primitives/overlays/Tooltip'
import { SettingsCard, SettingsSection } from '@velaros-ai/ui/product/layout/Settings'
import type { ReactElement } from 'react'
import { useNavigate } from 'react-router-dom'

import { useMemoizedFn, useTimerScope } from '@hooks/generic'
import type {
  CliConnectorCardViewModel,
  CliConnectorStatusTone,
} from '@hooks/settings/useCliConnectorSettings'
import { useCliConnectorSettings } from '@hooks/settings/useCliConnectorSettings'
import { requestInsertChatDraft } from '@utils/chat/chatDraftInsertion.utils'
import { useI18n } from '@/i18n'

import styles from '@/styles/components/settings/CliConnectorMarketplacePanel.module.css'

const StatusToneClassName: Record<CliConnectorStatusTone, string> = {
  checking: styles.statusChecking,
  ready: styles.statusReady,
  missing: styles.statusMissing,
  unauthenticated: styles.statusUnauthenticated,
  error: styles.statusError,
}

function renderConnectorAction(props: {
  connector: CliConnectorCardViewModel
  onInstall: () => void
  onAskModel: () => void
  askModelLabel: string
}): Nullable<ReactElement> {
  const { connector, onInstall, onAskModel, askModelLabel } = props
  const { action } = connector

  const askModelButton = connector.askModelKind ? (
    <BubbleTooltip content={askModelLabel}>
      <IconButton label={askModelLabel} variant="ghost" size="icon-sm" onClick={onAskModel}>
        <ChatCircleDotsIcon size={17} />
      </IconButton>
    </BubbleTooltip>
  ) : null

  switch (action.kind) {
    case 'install':
      return (
        <>
          <BubbleTooltip content={action.label}>
            <IconButton label={action.label} variant="ghost" size="icon-sm" onClick={onInstall}>
              <DownloadSimpleIcon size={17} />
            </IconButton>
          </BubbleTooltip>
          {askModelButton}
        </>
      )
    case 'auth':
      return (
        <>
          <BubbleTooltip content={action.label}>
            <IconButton label={action.label} variant="ghost" size="icon-sm" onClick={onAskModel}>
              <SignInIcon size={17} />
            </IconButton>
          </BubbleTooltip>
          {askModelButton}
        </>
      )
    case 'progress':
      return (
        <div className={styles.progressZone}>
          <Progress size="sm" value={0} indeterminate />
          <span className={styles.progressLabel}>{action.phaseLabel}</span>
        </div>
      )
    case 'status':
      return askModelButton
  }
}

export function CliConnectorMarketplacePanel(): ReactElement {
  const { t } = useI18n()
  const model = useCliConnectorSettings()
  const navigate = useNavigate()
  const timers = useTimerScope('CliConnectorMarketplacePanel')

  // 跳到聊天页并预填「让模型帮我装/配 X」：聊天页懒加载，输入框挂载前重试派发。
  const askModelToSetup = useMemoizedFn((connector: CliConnectorCardViewModel): void => {
    const key =
      connector.askModelKind === 'auth'
        ? 'settings.cliConnectorAuthAskModelPrompt'
        : 'settings.cliConnectorInstallAskModelPrompt'
    const prompt = t(key, { connector: connector.title, executable: connector.executable })
    void navigate('/chat')

    const tryInsert = (attempt: number): void => {
      if (requestInsertChatDraft(prompt) || attempt >= 15) return
      timers.after(200, () => tryInsert(attempt + 1), {
        label: 'cliConnectorMarketplace.askModelDraftRetry',
      })
    }
    tryInsert(0)
  })

  return (
    <SettingsSection
      title={t('settings.cliConnectorTitle')}
      description={t('settings.cliConnectorDescription')}
      titleAddon={
        <IconButton
          label={t('common.refresh')}
          variant="ghost"
          size="icon-sm"
          disabled={model.loading}
          onClick={model.refresh}
        >
          <ArrowClockwiseIcon size={17} />
        </IconButton>
      }
    >
      {!!model.stateMessage && (
        <SettingsCard>
          <div className={styles.stateRow}>{model.stateMessage}</div>
        </SettingsCard>
      )}

      {(!model.stateMessage && isEmpty(model.connectors)) && (
        <SettingsCard>
          <div className={styles.stateRow}>{t('settings.cliConnectorEmpty')}</div>
        </SettingsCard>
      )}

      {model.connectors.map((connector) => {
        const actionContent = renderConnectorAction({
          connector,
          onInstall: () => model.install(connector.id),
          onAskModel: () => askModelToSetup(connector),
          askModelLabel: t('settings.cliConnectorAskModelAction'),
        })

        return (
        <SettingsCard
          key={connector.id}
          className={`${styles.connectorCard} ${actionContent ? '' : styles.connectorCardNoAction}`}
        >
          <div className={styles.connectorMain}>
            <div className={styles.connectorTitleRow}>
              {!!connector.upstreamUrl && (
                <BubbleTooltip content={connector.upstreamLabel}>
                  <a
                    className={styles.upstreamLink}
                    href={connector.upstreamUrl}
                    target="_blank"
                    rel="noreferrer"
                    aria-label={`${connector.upstreamLabel} · ${connector.title}`}
                  >
                    <LinkSimpleIcon size={16} />
                  </a>
                </BubbleTooltip>
              )}
              <h3 className={styles.connectorTitle}>{connector.title}</h3>
              <span className={styles.executable}>{connector.executable}</span>
              <span className={`${styles.statusChip} ${StatusToneClassName[connector.statusTone]}`}>
                {connector.statusLabel}
              </span>
              {!!connector.versionLabel && (
                <span className={styles.executable}>{connector.versionLabel}</span>
              )}
            </div>
            <p className={styles.connectorDescription}>{connector.description}</p>
            {!!connector.errorLabel && (
              <p className={styles.errorText}>{connector.errorLabel}</p>
            )}
          </div>

          {!!actionContent && <div className={styles.connectorAction}>{actionContent}</div>}
        </SettingsCard>
        )
      })}
    </SettingsSection>
  )
}
