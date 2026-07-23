import type { ReactElement } from 'react'

import { isEmpty, truncate } from '@velaros/core'
import type {
  ActiveContextGovernanceDecision,
  ActiveContextGovernanceReport,
  ActiveContextGovernanceSuggestion,
  AppLocale,
  ChatContextRetrievalIndexDiagnostics,
  ChatSessionContextView,
} from '@velaros/core/types'
import { Paragraph } from '@velaros/ui/primitives/display/Paragraph'
import { Text } from '@velaros/ui/primitives/display/Text'

import type { ChatRuntimeContextUsageEstimate } from '@hooks/chat'
import { formatExactNumber } from '@utils/format/numberFormat.utils'
import { useI18n } from '@/i18n'

import { ContextOSGovernancePanel } from './ContextOSGovernancePanel'
import { ContextOSMetricGrid, type ContextOSMetricItem } from './ContextOSMetricGrid'
import { ContextOSPipelineStages } from './ContextOSPipelineStages'
import {
  buildContextOSPresentationModel,
  type ContextOSPresentationModel,
} from './contextOSPresentationModel'
import { ContextOSRecordCard } from './ContextOSRecordCard'
import { ContextOSStatusBadge } from './ContextOSStatusBadge'
import { ContextOSSubsection } from './ContextOSSubsection'

import styles from '@/styles/components/debug/panel/ContextOSPanel.module.css'

function isContextOSFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function isContextOSPresent<T>(value: T | null | undefined): value is T {
  return value !== null && value !== undefined
}

interface ContextOSTabPanelProps {
  contextView?: LooseOptional<ChatSessionContextView>
  contextViews?: ChatSessionContextView[]
  lastContextUsageEstimate?: LooseOptional<ChatRuntimeContextUsageEstimate>
  retrievalIndexDiagnostics?: LooseOptional<ChatContextRetrievalIndexDiagnostics>
  activeContextGovernanceReport?: LooseOptional<ActiveContextGovernanceReport>
  pendingGovernanceSuggestionIds?: string[]
  onApplyGovernanceDecision?: (
    suggestion: ActiveContextGovernanceSuggestion,
    decision: ActiveContextGovernanceDecision
  ) => void | Promise<any>
}

function formatNumber(locale: AppLocale, value: LooseOptional<number>): string {
  return isContextOSFiniteNumber(value) ? formatExactNumber(locale, value) : '-'
}

function formatPercent(value: LooseOptional<number>): string {
  return isContextOSFiniteNumber(value) ? `${value.toFixed(1)}%` : '-'
}

function buildOverviewMetrics(
  model: ContextOSPresentationModel,
  locale: AppLocale,
  t: ReturnType<typeof useI18n>['t']
): ContextOSMetricItem[] {
  return [
    {
      label: t('debug.contextOSPressureMetric'),
      value: formatPercent(model.overview.tokenPercent),
      detail: model.overview.pressureKind ?? undefined,
      status: isContextOSPresent(model.overview.tokenPercent) ? (
        <ContextOSStatusBadge
          label={
            model.overview.tokenPercent >= 85
              ? t('debug.contextOSPressureHigh')
              : model.overview.tokenPercent >= 65
                ? t('debug.contextOSPressureWatch')
                : t('debug.contextOSPressureOk')
          }
          tone={model.overview.tokenPercent >= 85 ? 'warn' : 'ok'}
        />
      ) : undefined,
    },
    {
      label: t('debug.contextOSTokensMetric'),
      value: formatNumber(locale, model.overview.estimatedTokens),
      detail: `payload ${formatPercent(model.overview.payloadPercent)}`,
    },
    {
      label: t('debug.contextOSContextViewMetric'),
      value: model.overview.contextViewProfile ?? '-',
      detail: model.overview.contextViewId ?? undefined,
    },
    {
      label: t('debug.contextOSRetrievalMetric'),
      value: model.overview.retrievalFresh === false ? 'stale' : model.overview.retrievalFresh === true ? 'fresh' : '-',
      detail: model.overview.retrievalStaleReason ?? `${model.overview.messageCount} messages`,
      status: isContextOSPresent(model.overview.retrievalFresh) ? (
        <ContextOSStatusBadge
          label={model.overview.retrievalFresh ? 'fresh' : 'stale'}
          tone={model.overview.retrievalFresh ? 'ok' : 'warn'}
        />
      ) : undefined,
    },
    {
      label: t('debug.contextOSEvidenceMetric'),
      value: model.overview.evidenceCount,
      detail: `${model.overview.retrievalHandleCount} handles`,
    },
    {
      label: t('debug.contextOSGovernanceMetric'),
      value: model.overview.actionableGovernanceSuggestionCount,
      detail: `${model.overview.governanceSuggestionCount} total suggestions`,
    },
  ]
}

function ContextOSEmptyLine(): ReactElement {
  return (
    <Paragraph spacing="none" className={styles.empty}>
      —
    </Paragraph>
  )
}

function renderPressureZones(
  model: ContextOSPresentationModel,
  locale: AppLocale,
  t: ReturnType<typeof useI18n>['t']
): ReactElement {
  if (isEmpty(model.pressureZones)) return <ContextOSEmptyLine />

  return (
    <div className={styles.recordList}>
      {model.pressureZones.map((zone) => (
        <ContextOSRecordCard
          key={zone.zone}
          title={zone.zone}
          badge={zone.topAction}
          meta={`${formatNumber(locale, zone.estimatedTokens)} tokens · ${formatNumber(locale, zone.chars)} chars · ${zone.entries} entries`}
          summary={zone.topReason ?? undefined}
        >
          {(isContextOSPresent(zone.overBudgetTokens) && zone.overBudgetTokens > 0) && (
            <Text className={styles.recordSummary}>
              {t('debug.contextOSOverBudget', {
                tokens: formatNumber(locale, zone.overBudgetTokens),
              })}
            </Text>
          )}
        </ContextOSRecordCard>
      ))}
    </div>
  )
}

function renderRetrievalQueries(
  model: ContextOSPresentationModel,
  locale: AppLocale,
  t: ReturnType<typeof useI18n>['t']
): ReactElement {
  if (isEmpty(model.retrievalQueries)) return <ContextOSEmptyLine />

  return (
    <div className={styles.recordList}>
      {model.retrievalQueries.map((query) => (
        <ContextOSRecordCard
          key={query.id}
          title={query.normalizedQuery}
          badge={query.kind}
          meta={`returned ${query.returnedCount}/${query.matchedCount} · top ${isContextOSFiniteNumber(query.topScore) ? query.topScore.toFixed(3) : '-'}`}
          summary={query.warning ?? (!isEmpty(query.matchReasons) ? query.matchReasons.join(', ') : query.query)}
        >
          {(query.retrievalCount > 1) && (
            <Text className={styles.recordSummary}>
              {t('debug.contextOSRepeatedQuery', {
                count: formatNumber(locale, query.retrievalCount),
              })}
            </Text>
          )}
        </ContextOSRecordCard>
      ))}
      {(model.hidden.ordinaryRetrievalQueryCount > 0) && (
        <Text className={styles.hiddenSummary}>
          {t('debug.contextOSHiddenSuccessfulQueries', {
            count: model.hidden.ordinaryRetrievalQueryCount,
          })}
        </Text>
      )}
    </div>
  )
}

function renderEvidence(model: ContextOSPresentationModel, locale: AppLocale): ReactElement {
  if (isEmpty(model.evidenceRecords) && isEmpty(model.retrievalHandles)) return <ContextOSEmptyLine />

  return (
    <div className={styles.recordList}>
      {model.evidenceRecords.map((record) => (
        <ContextOSRecordCard
          key={record.id}
          title={record.summary}
          badge={record.importance}
          meta={`${record.kind} · ${record.lifecycle} · ${record.freshness ?? 'unknown'}`}
          path={record.path}
          excerpt={record.excerpt ? truncate(record.excerpt, 420) : undefined}
        />
      ))}
      {model.retrievalHandles.map((handle) => (
        <ContextOSRecordCard
          key={handle.id}
          title={handle.label}
          badge={handle.kind}
          meta={`priority ${handle.priority.toFixed(2)} · ${formatNumber(locale, handle.estimatedChars)} chars`}
          summary={handle.summary}
        />
      ))}
    </div>
  )
}

export function ContextOSTabPanel({
  contextView = null,
  contextViews = [],
  lastContextUsageEstimate = null,
  retrievalIndexDiagnostics = null,
  activeContextGovernanceReport = null,
  pendingGovernanceSuggestionIds = [],
  onApplyGovernanceDecision,
}: ContextOSTabPanelProps): ReactElement {
  const { locale, t } = useI18n()
  const model = buildContextOSPresentationModel({
    locale,
    contextView,
    contextViews,
    retrievalIndexDiagnostics,
    activeContextGovernanceReport,
    lastContextUsageEstimate,
  })

  const hasAnyData =
    !!contextView ||
    !!retrievalIndexDiagnostics ||
    !!activeContextGovernanceReport ||
    !!lastContextUsageEstimate

  if (!hasAnyData) return <ContextOSEmptyLine />

  return (
    <div className={styles.tabPanel}>
      <ContextOSSubsection title={t('debug.contextOSOverview')}>
        <ContextOSMetricGrid items={buildOverviewMetrics(model, locale, t)} />
      </ContextOSSubsection>
      <ContextOSSubsection title={t('debug.contextOSPressureSection')}>
        {renderPressureZones(model, locale, t)}
      </ContextOSSubsection>
      <ContextOSSubsection title={t('debug.contextViewPipeline')}>
        {isEmpty(model.pipelineStages) ? (
          <ContextOSEmptyLine />
        ) : (
          <ContextOSPipelineStages stages={model.pipelineStages} />
        )}
      </ContextOSSubsection>
      <ContextOSSubsection title={t('debug.contextRetrievalPlane')}>
        {renderRetrievalQueries(model, locale, t)}
      </ContextOSSubsection>
      <ContextOSSubsection title={t('debug.contextViewEvidenceLedger')}>
        {renderEvidence(model, locale)}
      </ContextOSSubsection>
      <ContextOSSubsection title={t('debug.contextGovernancePlane')}>
        <ContextOSGovernancePanel
          controls={{
            report: activeContextGovernanceReport
              ? {
                  ...activeContextGovernanceReport,
                  suggestions: model.governanceSuggestions,
                }
              : null,
            pendingSuggestionIds: pendingGovernanceSuggestionIds,
            onDecision: onApplyGovernanceDecision,
          }}
          locale={locale}
        />
      </ContextOSSubsection>
    </div>
  )
}
