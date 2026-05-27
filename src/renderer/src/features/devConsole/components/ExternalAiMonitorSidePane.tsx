import { type ReactElement, useEffect, useMemo, useRef } from 'react'
import {
  ArrowClockwiseIcon,
  ChatCircleTextIcon,
  CheckCircleIcon,
  FlowArrowIcon,
  ListChecksIcon,
  WarningCircleIcon,
  XCircleIcon,
} from '@phosphor-icons/react'
import { StyleUtils } from '@utils'

import { Badge, IconButton, Paragraph, Text } from '@velaros/ui-foundation'

import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import type { ExternalAiMonitorMessage } from '@/features/devConsole/aiManager/externalAiMonitorTimeline'
import { mergeExternalAiMonitorMessages } from '@/features/devConsole/aiManager/externalAiMonitorTimeline'
import type {
  SelfIterationSupervisorLaneDetailKey,
  SelfIterationSupervisorLaneItem,
  SelfIterationSupervisorLaneTone,
} from '@/features/devConsole/selfIteration/selfIterationSupervisorLane'

import styles from '@/styles/features/devConsole/DevConsolePage.module.css'

const cx = StyleUtils.bindCx(styles)

interface ExternalAiMonitorSidePaneProps {
  items: SelfIterationSupervisorLaneItem[]
  managerItems: ExternalAiMonitorMessage[]
  managerStatus: ExternalAiMonitorManagerHistoryStatus
  status: ExternalAiMonitorStatus
  onRefresh: () => Promise<void>
  onRequestClose: () => void
}

export interface ExternalAiMonitorManagerHistoryStatus {
  isLoading: boolean
  error: Nullable<string>
  directiveCount: number
  actionCount: number
  latestRecordCreatedAt: Nullable<number>
}

export interface ExternalAiMonitorStatus {
  source: 'ledger' | 'stream'
  isLoading: boolean
  error: Nullable<string>
  taskId: Nullable<string>
  runId: Nullable<string>
  controlCount: number
  latestEventCreatedAt: Nullable<number>
}

function formatTime(timestamp: number, locale: string): string {
  return new Date(timestamp).toLocaleTimeString(locale, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}

function toneClass(tone: SelfIterationSupervisorLaneTone): string | undefined {
  switch (tone) {
    case 'active':
      return 'externalAiMonitorToneActive'
    case 'error':
      return 'externalAiMonitorToneError'
    case 'success':
      return 'externalAiMonitorToneSuccess'
    case 'warning':
      return 'externalAiMonitorToneWarning'
    default:
      return undefined
  }
}

function iconForTone(tone: SelfIterationSupervisorLaneTone): Nullable<ReactElement> {
  switch (tone) {
    case 'success':
      return <CheckCircleIcon size={16} weight="fill" />
    case 'error':
      return <WarningCircleIcon size={16} weight="fill" />
    default:
      return null
  }
}

function iconForMessage(item: ExternalAiMonitorMessage): ReactElement {
  switch (item.kind) {
    case 'directive':
      return <ChatCircleTextIcon size={16} />
    case 'control':
      return iconForTone(item.tone) ?? <FlowArrowIcon size={16} />
    default:
      return iconForTone(item.tone) ?? <ListChecksIcon size={16} />
  }
}

function badgeVariantForTone(
  tone: SelfIterationSupervisorLaneTone
): 'default' | 'destructive' | 'outline' | 'secondary' {
  switch (tone) {
    case 'error':
      return 'destructive'
    case 'success':
      return 'default'
    case 'active':
    case 'warning':
      return 'secondary'
    default:
      return 'outline'
  }
}

function sourceLabel(item: ExternalAiMonitorMessage): string {
  return item.source === 'ai-manager' ? 'AI Manager' : 'Supervisor'
}

export function ExternalAiMonitorSidePane({
  items,
  managerItems,
  managerStatus,
  status,
  onRefresh,
  onRequestClose,
}: ExternalAiMonitorSidePaneProps): ReactElement {
  const { t, locale } = useStableGlobalMessageTranslate()
  const transcriptRef = useRef<HTMLDivElement>(null)
  const detailLabels = {
    actionSummary: t('devConsole.supervisorLaneDetailActionSummary'),
    appliesTo: t('devConsole.supervisorLaneDetailAppliesTo'),
    approval: t('devConsole.supervisorLaneDetailApproval'),
    category: t('devConsole.supervisorLaneDetailCategory'),
    command: t('devConsole.supervisorLaneDetailCommand'),
    decision: t('devConsole.supervisorLaneDetailDecision'),
    delivery: t('devConsole.supervisorLaneDetailDelivery'),
    directive: t('devConsole.supervisorLaneDetailDirective'),
    effectiveScope: t('devConsole.supervisorLaneDetailEffectiveScope'),
    intent: t('devConsole.supervisorLaneDetailIntent'),
    message: t('devConsole.supervisorLaneDetailMessage'),
    model: t('devConsole.supervisorLaneDetailModel'),
    nextWatch: t('devConsole.supervisorLaneDetailNextWatch'),
    observed: t('devConsole.supervisorLaneDetailObserved'),
    outcome: t('devConsole.supervisorLaneDetailOutcome'),
    output: t('devConsole.supervisorLaneDetailOutput'),
    profile: t('devConsole.supervisorLaneDetailProfile'),
    qualityPolicy: t('devConsole.supervisorLaneDetailQualityPolicy'),
    qualityRun: t('devConsole.supervisorLaneDetailQualityRun'),
    qualityRuns: t('devConsole.supervisorLaneDetailQualityRuns'),
    qualityStatus: t('devConsole.supervisorLaneDetailQualityStatus'),
    reason: t('devConsole.supervisorLaneDetailReason'),
    repairs: t('devConsole.supervisorLaneDetailRepairs'),
    requestedBy: t('devConsole.supervisorLaneDetailRequestedBy'),
    risk: t('devConsole.supervisorLaneDetailRisk'),
    run: t('devConsole.supervisorLaneDetailRun'),
    runtime: t('devConsole.supervisorLaneDetailRuntime'),
    routes: t('devConsole.supervisorLaneDetailRoutes'),
    segments: t('devConsole.supervisorLaneDetailSegments'),
    session: t('devConsole.supervisorLaneDetailSession'),
    source: t('devConsole.supervisorLaneDetailSource'),
    status: t('devConsole.supervisorLaneDetailStatus'),
    stopReason: t('devConsole.supervisorLaneDetailStopReason'),
    suites: t('devConsole.supervisorLaneDetailSuites'),
    turnResult: t('devConsole.supervisorLaneDetailTurnResult'),
    target: t('devConsole.supervisorLaneDetailTarget'),
    task: t('devConsole.supervisorLaneDetailTask'),
    tool: t('devConsole.supervisorLaneDetailTool'),
    tools: t('devConsole.supervisorLaneDetailTools'),
    orchestrator: t('devConsole.supervisorLaneDetailOrchestrator'),
    visible: t('devConsole.supervisorLaneDetailVisible'),
  } satisfies Record<SelfIterationSupervisorLaneDetailKey, string>
  const messages = useMemo(
    () =>
      mergeExternalAiMonitorMessages({
        aiManagerMessages: managerItems,
        controls: items,
      }),
    [items, managerItems]
  )
  const latestMessage = toNullable(messages.at(-1))
  const isRefreshing = status.isLoading || managerStatus.isLoading

  useEffect(() => {
    const transcript = transcriptRef.current
    if (!transcript) return

    transcript.scrollTop = transcript.scrollHeight
  }, [latestMessage?.id, messages.length])

  return (
    <aside className={styles.externalAiMonitorPane}>
      <header className={styles.externalAiMonitorHeader}>
        <div className={styles.externalAiMonitorHeaderCopy}>
          <h2 className={styles.externalAiMonitorTitle}>{t('devConsole.supervisorLaneTitle')}</h2>
          <Paragraph spacing="none" className={styles.externalAiMonitorSubtitle}>
            {t('devConsole.supervisorLaneSubtitle')}
          </Paragraph>
        </div>
        <div className={styles.externalAiMonitorHeaderActions}>
          <IconButton
            variant="ghost"
            size="icon-sm"
            label={t('devConsole.supervisorLaneRefresh')}
            title={t('devConsole.supervisorLaneRefresh')}
            disabled={isRefreshing}
            onClick={() => {
              void onRefresh()
            }}
          >
            <ArrowClockwiseIcon size={14} className={optionalWhen(isRefreshing, styles.spinIcon)} />
          </IconButton>
          <IconButton
            variant="ghost"
            size="icon-sm"
            label={t('devConsole.supervisorLaneClose')}
            title={t('devConsole.supervisorLaneClose')}
            onClick={onRequestClose}
          >
            <XCircleIcon size={14} />
          </IconButton>
        </div>
      </header>

      <div ref={transcriptRef} className={styles.externalAiMonitorTranscript}>
        {messages.isEmpty ? (
          <div className={styles.externalAiMonitorEmpty}>
            <ChatCircleTextIcon size={22} />
            <Paragraph spacing="none">{t('devConsole.aiManagerHistoryEmpty')}</Paragraph>
          </div>
        ) : (
          messages.map((item) => {
            const kindLabel =
              item.kind === 'directive'
                ? t('devConsole.aiManagerDirectiveLabel')
                : item.kind === 'action'
                  ? t('devConsole.aiManagerActionLabel')
                  : t('devConsole.supervisorLaneOverviewTitle')
            return (
              <article
                key={item.id}
                className={cx(
                  'externalAiMonitorMessage',
                  item.kind === 'directive' && 'externalAiMonitorMessageDirective'
                )}
              >
                <div className={cx('externalAiMonitorAvatar', toneClass(item.tone))} aria-hidden>
                  {iconForMessage(item)}
                </div>
                <div
                  className={cx(
                    'externalAiMonitorBubble',
                    item.kind === 'directive' && 'externalAiMonitorBubbleDirective',
                    item.tone === 'error' && 'externalAiMonitorBubbleError'
                  )}
                >
                  <div className={styles.externalAiMonitorBubbleHeader}>
                    <div className={styles.externalAiMonitorSpeakerGroup}>
                      <Text className={styles.externalAiMonitorSpeaker} title={item.actorLabel}>
                        {item.actorLabel}
                      </Text>
                      <Badge
                        variant={badgeVariantForTone(item.tone)}
                        className={styles.externalAiMonitorKindBadge}
                      >
                        {kindLabel}
                      </Badge>
                    </div>
                    <Text className={styles.externalAiMonitorTime}>
                      {formatTime(item.createdAt, locale)}
                    </Text>
                  </div>
                  <Text className={styles.externalAiMonitorMessageTitle} title={item.title}>
                    {item.title}
                  </Text>
                  {item.body ? (
                    <Paragraph spacing="none" className={styles.externalAiMonitorBody}>
                      {item.body}
                    </Paragraph>
                  ) : null}
                  <div className={styles.externalAiMonitorMetaRow}>
                    <Badge
                      variant={badgeVariantForTone(item.tone)}
                      className={styles.externalAiMonitorStatusBadge}
                    >
                      {item.status}
                    </Badge>
                    <Text className={styles.externalAiMonitorSourceBadge}>{sourceLabel(item)}</Text>
                  </div>
                  {item.details.isEmpty ? null : (
                    <dl className={styles.externalAiMonitorDetails}>
                      {item.details.slice(0, 10).map((detail) => (
                        <div
                          key={`${item.id}:${detail.key}`}
                          className={styles.externalAiMonitorDetail}
                        >
                          <dt>{detailLabels[detail.key]}</dt>
                          <dd title={detail.value}>{detail.value}</dd>
                        </div>
                      ))}
                    </dl>
                  )}
                </div>
              </article>
            )
          })
        )}
      </div>
    </aside>
  )
}
