import type {
  AppLocale,
  ChatSessionContextView,
} from '@velaros-ai/agent/protocol'
import { isEmpty, isFiniteNumber, isPresent, toOptional, truncate } from '@velaros-ai/core'
import { Paragraph } from '@velaros-ai/ui/primitives/display/Paragraph'
import { Text } from '@velaros-ai/ui/primitives/display/Text'
import type { ReactElement } from 'react'

import type { ChatRuntimeContextUsageEstimate } from '@hooks/chat'
import { formatExactNumber } from '@utils/format/numberFormat.utils'
import { useI18n } from '@/i18n'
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

interface ContextOSTabPanelProps {
  contextView?: LooseOptional<ChatSessionContextView>
  contextViews?: ChatSessionContextView[]
  lastContextUsageEstimate?: LooseOptional<ChatRuntimeContextUsageEstimate>
}

function formatNumber(locale: AppLocale, value: LooseOptional<number>): string {
  return isFiniteNumber(value) ? formatExactNumber(locale, value) : '-'
}

function formatPercent(value: LooseOptional<number>): string {
  return isFiniteNumber(value) ? `${value.toFixed(1)}%` : '-'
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
      detail: toOptional(model.overview.pressureKind),
      status: isPresent(model.overview.tokenPercent) ? (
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
      detail: toOptional(model.overview.contextViewId),
    },
    {
      label: t('debug.contextOSEvidenceMetric'),
      value: model.overview.evidenceCount,
      detail: `${model.overview.retrievalHandleCount} handles`,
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
          summary={toOptional(zone.topReason)}
        >
          {isPresent(zone.overBudgetTokens) && zone.overBudgetTokens > 0 && (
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

function renderEvidence(model: ContextOSPresentationModel, locale: AppLocale): ReactElement {
  if (isEmpty(model.evidenceRecords) && isEmpty(model.retrievalHandles))
    return <ContextOSEmptyLine />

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
}: ContextOSTabPanelProps): ReactElement {
  const { locale, t } = useI18n()
  const model = buildContextOSPresentationModel({
    locale,
    contextView,
    contextViews,
    lastContextUsageEstimate,
  })

  const hasAnyData = !!contextView || !!lastContextUsageEstimate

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
      <ContextOSSubsection title={t('debug.contextViewEvidenceLedger')}>
        {renderEvidence(model, locale)}
      </ContextOSSubsection>
    </div>
  )
}
