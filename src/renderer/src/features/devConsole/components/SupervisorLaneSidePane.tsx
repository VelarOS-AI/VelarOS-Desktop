import { type ReactElement } from 'react'
import {
  ChatCircleTextIcon,
  CheckCircleIcon,
  FlowArrowIcon,
  ListChecksIcon,
  ShieldCheckIcon,
  SlidersHorizontalIcon,
  WarningCircleIcon,
  XCircleIcon,
} from '@phosphor-icons/react'
import { StyleUtils } from '@utils'

import { IconButton, Paragraph, Text } from '@velaros/ui-foundation'

import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import type {
  SelfIterationSupervisorLaneDetailKey,
  SelfIterationSupervisorLaneItem,
  SelfIterationSupervisorLaneTone,
} from '@/features/devConsole/selfIteration/selfIterationSupervisorLane'

import styles from '@/styles/features/devConsole/DevConsolePage.module.css'

const cx = StyleUtils.bindCx(styles)

interface SupervisorLaneSidePaneProps {
  items: SelfIterationSupervisorLaneItem[]
  onRequestClose: () => void
}

function formatTime(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}

function toneClass(tone: SelfIterationSupervisorLaneTone): string | undefined {
  switch (tone) {
    case 'active':
      return 'supervisorLaneIconActive'
    case 'error':
      return 'supervisorLaneIconError'
    case 'success':
      return 'supervisorLaneIconSuccess'
    case 'warning':
      return 'supervisorLaneIconWarning'
    default:
      return undefined
  }
}

function iconFor(item: SelfIterationSupervisorLaneItem): ReactElement {
  switch (item.action) {
    case 'abort-run':
      return <WarningCircleIcon size={16} weight="fill" />
    case 'append-message':
      return <ChatCircleTextIcon size={16} />
    case 'provide-approval':
      return item.tone === 'error' ? (
        <XCircleIcon size={16} weight="fill" />
      ) : (
        <ShieldCheckIcon size={16} weight="fill" />
      )
    case 'record-supervisor-turn':
      return <FlowArrowIcon size={16} />
    case 'run-quality':
      return item.tone === 'success' ? (
        <CheckCircleIcon size={16} weight="fill" />
      ) : item.tone === 'error' ? (
        <WarningCircleIcon size={16} weight="fill" />
      ) : (
        <ListChecksIcon size={16} />
      )
    case 'set-execution-profile':
    case 'set-permission-profile':
    case 'set-plugin-profile':
      return <SlidersHorizontalIcon size={16} />
    default:
      return <FlowArrowIcon size={16} />
  }
}

export function SupervisorLaneSidePane({
  items,
  onRequestClose,
}: SupervisorLaneSidePaneProps): ReactElement {
  const { t } = useStableGlobalMessageTranslate()
  const detailLabels = {
    actionSummary: t('devConsole.supervisorLaneDetailActionSummary'),
    approval: t('devConsole.supervisorLaneDetailApproval'),
    command: t('devConsole.supervisorLaneDetailCommand'),
    decision: t('devConsole.supervisorLaneDetailDecision'),
    delivery: t('devConsole.supervisorLaneDetailDelivery'),
    forceTarget: t('devConsole.supervisorLaneDetailForceTarget'),
    message: t('devConsole.supervisorLaneDetailMessage'),
    nextWatch: t('devConsole.supervisorLaneDetailNextWatch'),
    observed: t('devConsole.supervisorLaneDetailObserved'),
    profile: t('devConsole.supervisorLaneDetailProfile'),
    qualityPolicy: t('devConsole.supervisorLaneDetailQualityPolicy'),
    qualityRun: t('devConsole.supervisorLaneDetailQualityRun'),
    reason: t('devConsole.supervisorLaneDetailReason'),
    requestedBy: t('devConsole.supervisorLaneDetailRequestedBy'),
    risk: t('devConsole.supervisorLaneDetailRisk'),
    run: t('devConsole.supervisorLaneDetailRun'),
    status: t('devConsole.supervisorLaneDetailStatus'),
    stopTarget: t('devConsole.supervisorLaneDetailStopTarget'),
    suites: t('devConsole.supervisorLaneDetailSuites'),
    turnResult: t('devConsole.supervisorLaneDetailTurnResult'),
    target: t('devConsole.supervisorLaneDetailTarget'),
    task: t('devConsole.supervisorLaneDetailTask'),
  } satisfies Record<SelfIterationSupervisorLaneDetailKey, string>

  return (
    <aside className={styles.supervisorLanePane}>
      <header className={styles.supervisorLaneHeader}>
        <div className={styles.supervisorLaneHeaderCopy}>
          <h2 className={styles.supervisorLaneTitle}>{t('devConsole.supervisorLaneTitle')}</h2>
          <Paragraph spacing="none" className={styles.supervisorLaneSubtitle}>
            {t('devConsole.supervisorLaneSubtitle')}
          </Paragraph>
        </div>
        <IconButton
          variant="ghost"
          size="icon-sm"
          label={t('devConsole.supervisorLaneClose')}
          title={t('devConsole.supervisorLaneClose')}
          onClick={onRequestClose}
        >
          <XCircleIcon size={14} />
        </IconButton>
      </header>
      <div className={styles.supervisorLaneList}>
        {items.isEmpty ? (
          <div className={styles.supervisorLaneEmpty}>
            <FlowArrowIcon size={18} />
            <Paragraph spacing="none">{t('devConsole.supervisorLaneEmpty')}</Paragraph>
          </div>
        ) : (
          items.map((item) => (
            <article key={item.id} className={styles.supervisorLaneItem}>
              <div
                className={cx(
                  'supervisorLaneIcon',
                  toneClass(item.tone)
                )}
                aria-hidden
              >
                {iconFor(item)}
              </div>
              <div className={styles.supervisorLaneItemBody}>
                <div className={styles.supervisorLaneItemHeader}>
                  <Text className={styles.supervisorLaneItemTitle} title={item.title}>
                    {item.title}
                  </Text>
                  <Text className={styles.supervisorLaneTime}>{formatTime(item.createdAt)}</Text>
                </div>
                <Text className={styles.supervisorLaneAction}>{item.action}</Text>
                {item.summary ? (
                  <Paragraph spacing="none" className={styles.supervisorLaneSummary}>
                    {item.summary.truncate(160)}
                  </Paragraph>
                ) : null}
                <dl className={styles.supervisorLaneDetails}>
                  {item.details.slice(0, 8).map((detail) => (
                    <div key={`${item.id}:${detail.key}`} className={styles.supervisorLaneDetail}>
                      <dt>{detailLabels[detail.key]}</dt>
                      <dd title={detail.value}>{detail.value}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            </article>
          ))
        )}
      </div>
    </aside>
  )
}
