import { type ReactElement } from 'react'
import {
  ArrowClockwiseIcon,
  ChatCircleTextIcon,
  CheckCircleIcon,
  ClockCounterClockwiseIcon,
  FlowArrowIcon,
  ListChecksIcon,
  ShieldCheckIcon,
  SlidersHorizontalIcon,
  WarningCircleIcon,
  XCircleIcon,
} from '@phosphor-icons/react'
import { StyleUtils } from '@utils'

import { IconButton, Paragraph, Text } from '@velaros/ui-foundation'

import type { ChatRuntimeState, ChatTraceEvent } from '@hooks/chat'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import { getChatStatusMeta } from '@utils/chat/chatStatus.utils'
import { formatTraceTimestamp, getTraceEventMeta } from '@utils/chat/chatTrace.utils'
import type { AiManagerHistoryTimelineItem } from '@/features/devConsole/aiManager/aiManagerHistoryTimeline'
import {
  buildSupervisorLaneOverview,
  type SelfIterationSupervisorLaneDetailKey,
  type SelfIterationSupervisorLaneItem,
  type SelfIterationSupervisorLaneTone,
} from '@/features/devConsole/selfIteration/selfIterationSupervisorLane'

import styles from '@/styles/features/devConsole/DevConsolePage.module.css'

const cx = StyleUtils.bindCx(styles)

interface SupervisorLaneSidePaneProps {
  trace: ChatTraceEvent[]
  runtime: ChatRuntimeState
  liveTraceSummary?: LooseOptional<string>
  items: SelfIterationSupervisorLaneItem[]
  managerItems: AiManagerHistoryTimelineItem[]
  managerStatus: SupervisorLaneManagerHistoryStatus
  status: SupervisorLaneSidePaneStatus
  onRefresh: () => Promise<void>
  onRequestClose: () => void
}

export interface SupervisorLaneManagerHistoryStatus {
  isLoading: boolean
  error: Nullable<string>
  directiveCount: number
  actionCount: number
  latestRecordCreatedAt: Nullable<number>
}

export interface SupervisorLaneSidePaneStatus {
  source: 'ledger' | 'stream'
  isLoading: boolean
  error: Nullable<string>
  taskId: Nullable<string>
  runId: Nullable<string>
  controlCount: number
  latestEventCreatedAt: Nullable<number>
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
    case 'inspect-runtime-context':
      return <ListChecksIcon size={16} />
    case 'takeover-turn':
      return <FlowArrowIcon size={16} />
    case 'probe-tool':
      return item.tone === 'success' ? (
        <CheckCircleIcon size={16} weight="fill" />
      ) : item.tone === 'error' ? (
        <WarningCircleIcon size={16} weight="fill" />
      ) : (
        <ListChecksIcon size={16} />
      )
    case 'provide-approval':
      return item.tone === 'error' ? (
        <XCircleIcon size={16} weight="fill" />
      ) : (
        <ShieldCheckIcon size={16} weight="fill" />
      )
    case 'record-supervisor-turn':
      return <FlowArrowIcon size={16} />
    case 'record-supervisor-evaluation':
      return item.tone === 'success' ? (
        <CheckCircleIcon size={16} weight="fill" />
      ) : item.tone === 'error' ? (
        <WarningCircleIcon size={16} weight="fill" />
      ) : (
        <ListChecksIcon size={16} />
      )
    case 'request-promotion':
      return item.tone === 'success' ? (
        <CheckCircleIcon size={16} weight="fill" />
      ) : item.tone === 'error' ? (
        <XCircleIcon size={16} weight="fill" />
      ) : (
        <FlowArrowIcon size={16} />
      )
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

function iconForManagerItem(item: AiManagerHistoryTimelineItem): ReactElement {
  if (item.kind === 'directive') {
    return <FlowArrowIcon size={16} />
  }

  switch (item.tone) {
    case 'success':
      return <CheckCircleIcon size={16} weight="fill" />
    case 'error':
      return <WarningCircleIcon size={16} weight="fill" />
    default:
      return <ListChecksIcon size={16} />
  }
}

function iconForTrace(event: ChatTraceEvent): ReactElement {
  switch (event.kind) {
    case 'run-start':
    case 'turn-start':
    case 'turn-context':
      return <ClockCounterClockwiseIcon size={16} />
    case 'tool-start':
    case 'tool-finish':
      return <ListChecksIcon size={16} />
    case 'done':
      return <CheckCircleIcon size={16} weight="fill" />
    case 'aborted':
    case 'max-steps':
    case 'awaiting-confirmation':
    case 'awaiting-input':
      return <WarningCircleIcon size={16} weight="fill" />
    case 'error':
      return <XCircleIcon size={16} weight="fill" />
    default:
      return <FlowArrowIcon size={16} />
  }
}

function toneForTrace(event: ChatTraceEvent): SelfIterationSupervisorLaneTone {
  const hasError = event.kind === 'error' || (event.kind === 'tool-finish' && !!event.error)
  if (hasError) {
    return 'error'
  }

  switch (event.kind) {
    case 'done':
    case 'tool-finish':
      return 'success'
    case 'aborted':
    case 'max-steps':
    case 'awaiting-confirmation':
    case 'awaiting-input':
    case 'reconnecting':
      return 'warning'
    case 'turn-start':
    case 'tool-start':
    case 'context-compaction':
      return 'active'
    default:
      return 'default'
  }
}

export function SupervisorLaneSidePane({
  trace,
  runtime,
  liveTraceSummary,
  items,
  managerItems,
  managerStatus,
  status,
  onRefresh,
  onRequestClose,
}: SupervisorLaneSidePaneProps): ReactElement {
  const { t, locale } = useStableGlobalMessageTranslate()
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
    forceTarget: t('devConsole.supervisorLaneDetailForceTarget'),
    intent: t('devConsole.supervisorLaneDetailIntent'),
    message: t('devConsole.supervisorLaneDetailMessage'),
    model: t('devConsole.supervisorLaneDetailModel'),
    nextWatch: t('devConsole.supervisorLaneDetailNextWatch'),
    observed: t('devConsole.supervisorLaneDetailObserved'),
    outcome: t('devConsole.supervisorLaneDetailOutcome'),
    output: t('devConsole.supervisorLaneDetailOutput'),
    promotion: t('devConsole.supervisorLaneDetailPromotion'),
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
    stopTarget: t('devConsole.supervisorLaneDetailStopTarget'),
    suites: t('devConsole.supervisorLaneDetailSuites'),
    turnResult: t('devConsole.supervisorLaneDetailTurnResult'),
    target: t('devConsole.supervisorLaneDetailTarget'),
    task: t('devConsole.supervisorLaneDetailTask'),
    tool: t('devConsole.supervisorLaneDetailTool'),
    tools: t('devConsole.supervisorLaneDetailTools'),
    orchestrator: t('devConsole.supervisorLaneDetailOrchestrator'),
    visible: t('devConsole.supervisorLaneDetailVisible'),
  } satisfies Record<SelfIterationSupervisorLaneDetailKey, string>
  const overview = buildSupervisorLaneOverview(items)
  const runtimeStatusMeta = getChatStatusMeta(runtime, t)
  const traceItems = trace.slice(-40).reverse()
  const statusTone = status.error
    ? 'error'
    : status.isLoading
      ? 'active'
      : status.source === 'stream'
        ? 'success'
        : 'default'
  const statusTitle =
    status.source === 'stream'
      ? t('devConsole.supervisorLaneSourceStream')
      : t('devConsole.supervisorLaneSourceLedger')
  const statusSummary = status.error
    ? status.error
    : status.isLoading
      ? t('devConsole.supervisorLaneRefreshing')
      : status.source === 'stream'
        ? t('devConsole.supervisorLaneSourceStreamDescription')
        : t('devConsole.supervisorLaneSourceLedgerDescription')
  const latestEventTime = status.latestEventCreatedAt
    ? formatTime(status.latestEventCreatedAt)
    : null
  const managerStatusTone = managerStatus.error
    ? 'error'
    : managerStatus.isLoading
      ? 'active'
      : managerItems.isEmpty
        ? 'default'
        : 'success'
  const managerStatusSummary = managerStatus.error
    ? managerStatus.error
    : managerStatus.isLoading
      ? t('devConsole.aiManagerHistoryRefreshing')
      : t('devConsole.aiManagerHistoryDescription')
  const latestManagerRecordTime = managerStatus.latestRecordCreatedAt
    ? formatTime(managerStatus.latestRecordCreatedAt)
    : null
  const isRuntimeLive =
    runtime.status === 'running' ||
    runtime.status === 'awaiting-confirmation' ||
    runtime.status === 'awaiting-input'
  const liveSummary =
    liveTraceSummary || runtimeStatusMeta.detail || t('devConsole.runtimeTraceEmpty')
  const hasExternalAudit =
    items.length > 0 ||
    managerItems.length > 0 ||
    status.isLoading ||
    managerStatus.isLoading ||
    !!status.error ||
    !!managerStatus.error
  const externalAuditCount = items.length + managerItems.length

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
        <div className={styles.supervisorLaneSectionHeader}>
          <Text className={styles.supervisorLaneSectionTitle}>
            {t('devConsole.runtimeTraceTitle')}
          </Text>
          <Text className={styles.supervisorLaneSectionMeta}>{trace.length}</Text>
        </div>
        <article
          className={cx('supervisorLaneItem', isRuntimeLive ? 'supervisorLaneLiveItem' : undefined)}
        >
          <div
            className={cx(
              'supervisorLaneIcon',
              toneClass(
                isRuntimeLive ? 'active' : runtime.status === 'failed' ? 'error' : 'default'
              )
            )}
            aria-hidden
          >
            <ClockCounterClockwiseIcon size={16} />
          </div>
          <div className={styles.supervisorLaneItemBody}>
            <div className={styles.supervisorLaneItemHeader}>
              <span className={styles.supervisorLaneLiveTitle}>
                {isRuntimeLive ? <span className={styles.supervisorLanePulseDot} /> : null}
                <Text className={styles.supervisorLaneItemTitle}>
                  {t('devConsole.runtimeTraceCurrentRun')}
                </Text>
              </span>
              <Text className={styles.supervisorLaneAction}>{runtimeStatusMeta.label}</Text>
            </div>
            <Paragraph
              spacing="none"
              className={cx(
                'supervisorLaneSummary',
                isRuntimeLive ? 'supervisorLaneLiveSummary' : undefined
              )}
            >
              {liveSummary.truncate(180)}
            </Paragraph>
            <dl className={styles.supervisorLaneDetails}>
              {runtime.teamPhase ? (
                <div className={styles.supervisorLaneDetail}>
                  <dt>{t('devConsole.runtimeTracePhase')}</dt>
                  <dd>{runtimeStatusMeta.detail ?? runtime.teamPhase}</dd>
                </div>
              ) : null}
              {runtime.activeTurn ? (
                <div className={styles.supervisorLaneDetail}>
                  <dt>{t('devConsole.runtimeTraceTurn')}</dt>
                  <dd>{runtime.activeTurn}</dd>
                </div>
              ) : null}
              {runtime.completedTurns ? (
                <div className={styles.supervisorLaneDetail}>
                  <dt>{t('devConsole.runtimeTraceCompletedTurns')}</dt>
                  <dd>{runtime.completedTurns}</dd>
                </div>
              ) : null}
            </dl>
          </div>
        </article>
        {traceItems.isEmpty ? (
          <div className={styles.supervisorLaneEmpty}>
            <ClockCounterClockwiseIcon size={18} />
            <Paragraph spacing="none">{t('devConsole.runtimeTraceEmpty')}</Paragraph>
          </div>
        ) : (
          traceItems.map((event) => {
            const meta = getTraceEventMeta(event, locale)
            return (
              <article key={event.id} className={styles.supervisorLaneItem}>
                <div
                  className={cx('supervisorLaneIcon', toneClass(toneForTrace(event)))}
                  aria-hidden
                >
                  {iconForTrace(event)}
                </div>
                <div className={styles.supervisorLaneItemBody}>
                  <div className={styles.supervisorLaneItemHeader}>
                    <Text className={styles.supervisorLaneItemTitle} title={meta.title}>
                      {meta.title}
                    </Text>
                    <Text className={styles.supervisorLaneTime}>
                      {formatTraceTimestamp(event.timestamp, locale)}
                    </Text>
                  </div>
                  <Text className={styles.supervisorLaneAction}>{event.kind}</Text>
                  {meta.detail ? (
                    <Paragraph spacing="none" className={styles.supervisorLaneSummary}>
                      {meta.detail.truncate(180)}
                    </Paragraph>
                  ) : null}
                  <dl className={styles.supervisorLaneDetails}>
                    {event.turn ? (
                      <div className={styles.supervisorLaneDetail}>
                        <dt>{t('devConsole.runtimeTraceTurn')}</dt>
                        <dd>{event.turn}</dd>
                      </div>
                    ) : null}
                    {event.toolName ? (
                      <div className={styles.supervisorLaneDetail}>
                        <dt>{detailLabels.tool}</dt>
                        <dd title={event.toolName}>{event.toolName}</dd>
                      </div>
                    ) : null}
                    {event.evidence?.length ? (
                      <div className={styles.supervisorLaneDetail}>
                        <dt>{t('devConsole.runtimeTraceEvidence')}</dt>
                        <dd>{event.evidence.length}</dd>
                      </div>
                    ) : null}
                  </dl>
                </div>
              </article>
            )
          })
        )}
        {hasExternalAudit ? (
          <>
            <div className={styles.supervisorLaneSectionHeader}>
              <Text className={styles.supervisorLaneSectionTitle}>
                {t('devConsole.externalAuditTitle')}
              </Text>
              <Text className={styles.supervisorLaneSectionMeta}>{externalAuditCount}</Text>
            </div>
            <article className={styles.supervisorLaneItem}>
              <div className={cx('supervisorLaneIcon', toneClass(statusTone))} aria-hidden>
                {status.error ? (
                  <WarningCircleIcon size={16} weight="fill" />
                ) : (
                  <FlowArrowIcon size={16} />
                )}
              </div>
              <div className={styles.supervisorLaneItemBody}>
                <div className={styles.supervisorLaneItemHeader}>
                  <Text className={styles.supervisorLaneItemTitle} title={statusTitle}>
                    {statusTitle}
                  </Text>
                  <Text className={styles.supervisorLaneAction}>{status.controlCount}</Text>
                  <IconButton
                    variant="ghost"
                    size="icon-sm"
                    label={t('devConsole.supervisorLaneRefresh')}
                    title={t('devConsole.supervisorLaneRefresh')}
                    disabled={status.isLoading}
                    onClick={() => {
                      void onRefresh()
                    }}
                  >
                    <ArrowClockwiseIcon size={14} />
                  </IconButton>
                </div>
                <Paragraph spacing="none" className={styles.supervisorLaneSummary}>
                  {statusSummary.truncate(160)}
                </Paragraph>
                <dl className={styles.supervisorLaneDetails}>
                  {status.taskId ? (
                    <div className={styles.supervisorLaneDetail}>
                      <dt>{detailLabels.task}</dt>
                      <dd title={status.taskId}>{status.taskId}</dd>
                    </div>
                  ) : null}
                  {status.runId ? (
                    <div className={styles.supervisorLaneDetail}>
                      <dt>{detailLabels.run}</dt>
                      <dd title={status.runId}>{status.runId}</dd>
                    </div>
                  ) : null}
                  {latestEventTime ? (
                    <div className={styles.supervisorLaneDetail}>
                      <dt>{detailLabels.status}</dt>
                      <dd title={latestEventTime}>{latestEventTime}</dd>
                    </div>
                  ) : null}
                </dl>
              </div>
            </article>
            <div className={styles.supervisorLaneSectionHeader}>
              <Text className={styles.supervisorLaneSectionTitle}>
                {t('devConsole.aiManagerHistoryTitle')}
              </Text>
              <Text className={styles.supervisorLaneSectionMeta}>
                {managerStatus.directiveCount}/{managerStatus.actionCount}
              </Text>
            </div>
            <article className={styles.supervisorLaneItem}>
              <div className={cx('supervisorLaneIcon', toneClass(managerStatusTone))} aria-hidden>
                <FlowArrowIcon size={16} />
              </div>
              <div className={styles.supervisorLaneItemBody}>
                <div className={styles.supervisorLaneItemHeader}>
                  <Text
                    className={styles.supervisorLaneItemTitle}
                    title={t('devConsole.aiManagerHistoryTitle')}
                  >
                    {t('devConsole.aiManagerHistoryTitle')}
                  </Text>
                  <Text className={styles.supervisorLaneAction}>
                    {t('devConsole.aiManagerHistorySource')}
                  </Text>
                </div>
                <Paragraph spacing="none" className={styles.supervisorLaneSummary}>
                  {managerStatusSummary.truncate(160)}
                </Paragraph>
                <dl className={styles.supervisorLaneDetails}>
                  <div className={styles.supervisorLaneDetail}>
                    <dt>{t('devConsole.aiManagerDirectiveLabel')}</dt>
                    <dd>{managerStatus.directiveCount}</dd>
                  </div>
                  <div className={styles.supervisorLaneDetail}>
                    <dt>{t('devConsole.aiManagerActionLabel')}</dt>
                    <dd>{managerStatus.actionCount}</dd>
                  </div>
                  {latestManagerRecordTime ? (
                    <div className={styles.supervisorLaneDetail}>
                      <dt>{detailLabels.status}</dt>
                      <dd title={latestManagerRecordTime}>{latestManagerRecordTime}</dd>
                    </div>
                  ) : null}
                </dl>
              </div>
            </article>
            {managerItems.isEmpty ? (
              <div className={styles.supervisorLaneCompactEmpty}>
                {t('devConsole.aiManagerHistoryEmpty')}
              </div>
            ) : (
              managerItems.map((item) => (
                <article key={item.id} className={styles.supervisorLaneItem}>
                  <div className={cx('supervisorLaneIcon', toneClass(item.tone))} aria-hidden>
                    {iconForManagerItem(item)}
                  </div>
                  <div className={styles.supervisorLaneItemBody}>
                    <div className={styles.supervisorLaneItemHeader}>
                      <Text className={styles.supervisorLaneItemTitle} title={item.title}>
                        {item.kind === 'directive'
                          ? t('devConsole.aiManagerDirectiveLabel')
                          : t('devConsole.aiManagerActionLabel')}{' '}
                        · {item.title}
                      </Text>
                      <Text className={styles.supervisorLaneTime}>
                        {formatTime(item.createdAt)}
                      </Text>
                    </div>
                    <Text className={styles.supervisorLaneAction}>{item.status}</Text>
                    {item.summary ? (
                      <Paragraph spacing="none" className={styles.supervisorLaneSummary}>
                        {item.summary.truncate(160)}
                      </Paragraph>
                    ) : null}
                    <dl className={styles.supervisorLaneDetails}>
                      {item.details.slice(0, 8).map((detail) => (
                        <div
                          key={`${item.id}:${detail.key}`}
                          className={styles.supervisorLaneDetail}
                        >
                          <dt>{detailLabels[detail.key]}</dt>
                          <dd title={detail.value}>{detail.value}</dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                </article>
              ))
            )}
            <div className={styles.supervisorLaneSectionHeader}>
              <Text className={styles.supervisorLaneSectionTitle}>
                {t('devConsole.supervisorLaneOverviewTitle')}
              </Text>
              <Text className={styles.supervisorLaneSectionMeta}>{items.length}</Text>
            </div>
            {items.isEmpty ? (
              <div className={styles.supervisorLaneEmpty}>
                <FlowArrowIcon size={18} />
                <Paragraph spacing="none">{t('devConsole.supervisorLaneEmpty')}</Paragraph>
              </div>
            ) : (
              <>
                {overview ? (
                  <article key={overview.id} className={styles.supervisorLaneItem}>
                    <div className={cx('supervisorLaneIcon', toneClass(overview.tone))} aria-hidden>
                      <FlowArrowIcon size={16} />
                    </div>
                    <div className={styles.supervisorLaneItemBody}>
                      <div className={styles.supervisorLaneItemHeader}>
                        <Text className={styles.supervisorLaneItemTitle} title={overview.title}>
                          {t('devConsole.supervisorLaneOverviewTitle')}
                        </Text>
                        <Text className={styles.supervisorLaneAction}>{overview.title}</Text>
                      </div>
                      {overview.summary ? (
                        <Paragraph spacing="none" className={styles.supervisorLaneSummary}>
                          {overview.summary.truncate(180)}
                        </Paragraph>
                      ) : null}
                      <dl className={styles.supervisorLaneDetails}>
                        {overview.details.slice(0, 8).map((detail) => (
                          <div
                            key={`${overview.id}:${detail.key}`}
                            className={styles.supervisorLaneDetail}
                          >
                            <dt>{detailLabels[detail.key]}</dt>
                            <dd title={detail.value}>{detail.value}</dd>
                          </div>
                        ))}
                      </dl>
                    </div>
                  </article>
                ) : null}
                {items.map((item) => (
                  <article key={item.id} className={styles.supervisorLaneItem}>
                    <div className={cx('supervisorLaneIcon', toneClass(item.tone))} aria-hidden>
                      {iconFor(item)}
                    </div>
                    <div className={styles.supervisorLaneItemBody}>
                      <div className={styles.supervisorLaneItemHeader}>
                        <Text className={styles.supervisorLaneItemTitle} title={item.title}>
                          {item.title}
                        </Text>
                        <Text className={styles.supervisorLaneTime}>
                          {formatTime(item.createdAt)}
                        </Text>
                      </div>
                      <Text className={styles.supervisorLaneAction}>{item.action}</Text>
                      {item.summary ? (
                        <Paragraph spacing="none" className={styles.supervisorLaneSummary}>
                          {item.summary.truncate(160)}
                        </Paragraph>
                      ) : null}
                      <dl className={styles.supervisorLaneDetails}>
                        {item.details.slice(0, 10).map((detail) => (
                          <div
                            key={`${item.id}:${detail.key}`}
                            className={styles.supervisorLaneDetail}
                          >
                            <dt>{detailLabels[detail.key]}</dt>
                            <dd title={detail.value}>{detail.value}</dd>
                          </div>
                        ))}
                      </dl>
                    </div>
                  </article>
                ))}
              </>
            )}
          </>
        ) : null}
      </div>
    </aside>
  )
}
