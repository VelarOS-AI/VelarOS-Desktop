import { Button } from '@velaros/ui/primitives/buttons/Button'
import { Paragraph } from '@velaros/ui/primitives/display/Paragraph'
import { Text } from '@velaros/ui/primitives/display/Text'
import type { ReactNode } from 'react'

import type {
  ActiveContextGovernanceDecision,
  ActiveContextGovernanceReport,
  ActiveContextGovernanceSuggestion,
  AppLocale,
  ChatContextRetrievalIndexDiagnostics,
  ChatSessionContextView,
} from '@velaros/core/types'
import { formatDebugValue } from '@utils/chat/chatTrace.utils'
import { formatExactNumber } from '@utils/format/numberFormat.utils'
import { translateMessage } from '@/i18n'

import {
  ContextOSMetricGrid,
  type ContextOSMetricItem,
} from '../context/ContextOSMetricGrid'
import {
  formatContextDebugTimestamp,
  ContextOSPipelineStages,
} from '../context/ContextOSPipelineStages'
import { ContextOSRecordCard } from '../context/ContextOSRecordCard'
import { type DisclosureItem, renderBlocks, renderSection } from '../panel/ChatDebug.shared'

import contextStyles from '@/styles/components/debug/panel/ContextOSPanel.module.css'
import styles from '@/styles/components/debug/panel/ChatDebugPanel.module.css'

function renderValueBlock(value: any): ReactNode {
  return <pre className={contextStyles.code}>{formatDebugValue(value)}</pre>
}

interface ContextViewRestoreControls {
  activeViewId?: LooseOptional<string>
  onRestore?: (viewId: string) => void | Promise<any>
}

function renderRetrievalHandles(
  contextView: ChatSessionContextView,
  locale: AppLocale
): ReactNode {
  if (contextView.retrievalHandles.isEmpty) {
    return (
      <Paragraph spacing="none" className={contextStyles.empty}>
        {translateMessage(locale, 'debug.noData')}
      </Paragraph>
    )
  }

  return (
    <div className={contextStyles.recordList}>
      {contextView.retrievalHandles.slice(0, 12).map((handle) => (
        <ContextOSRecordCard
          key={handle.id}
          title={handle.label}
          badge={handle.kind}
          meta={`priority ${handle.priority.toFixed(2)} · ${formatExactNumber(locale, handle.estimatedChars)} chars`}
          summary={handle.summary}
        />
      ))}
    </div>
  )
}

function renderEvidenceCards(contextView: ChatSessionContextView, locale: AppLocale): ReactNode {
  if (contextView.evidenceLedger.isEmpty) {
    return (
      <Paragraph spacing="none" className={contextStyles.empty}>
        {translateMessage(locale, 'debug.noData')}
      </Paragraph>
    )
  }

  return (
    <div className={contextStyles.recordList}>
      {contextView.evidenceLedger.slice(0, 12).map((record) => (
        <ContextOSRecordCard
          key={record.id}
          title={record.summary}
          badge={record.importance}
          meta={`${record.kind} · ${record.lifecycle} · ${record.freshness ?? 'unknown'}`}
          path={record.path}
          excerpt={record.excerpt ? record.excerpt.truncate(520) : undefined}
        />
      ))}
    </div>
  )
}

function renderContextViewVersions(
  contextViews: ChatSessionContextView[],
  contextView: ChatSessionContextView,
  locale: AppLocale,
  restoreControls: ContextViewRestoreControls = {}
): ReactNode {
  if (contextViews.isEmpty) {
    return (
      <Paragraph spacing="none" className={contextStyles.empty}>
        {translateMessage(locale, 'debug.noData')}
      </Paragraph>
    )
  }

  const activeViewId = restoreControls.activeViewId ?? contextView.id
  const versions = [...contextViews].sort((left, right) => right.createdAt - left.createdAt)

  return (
    <div className={contextStyles.recordList}>
      {versions.map((view) => {
        const isActive = view.id === activeViewId
        const canRestore = !isActive && !!restoreControls.onRestore
        return (
          <ContextOSRecordCard
            key={view.id}
            title={view.id}
            badge={
              isActive
                ? translateMessage(locale, 'debug.contextViewActive')
                : view.trigger
            }
            meta={`${formatContextDebugTimestamp(locale, view.createdAt)} · ${view.pipeline.profile} · after ${view.estimatedAfter.percent.toFixed(1)}%`}
            summary={`evidence ${view.evidenceLedger.length} · handles ${view.retrievalHandles.length} · removed ${view.removedMessages} · source ${view.sourceMessageCount}`}
            actions={
              <>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!canRestore}
                  onClick={() => {
                    void restoreControls.onRestore?.(view.id)
                  }}
                >
                  {isActive
                    ? translateMessage(locale, 'debug.contextViewActive')
                    : translateMessage(locale, 'debug.contextViewRestore')}
                </Button>
                {!canRestore && !isActive ? (
                  <Text className={contextStyles.recordMeta}>
                    {translateMessage(locale, 'debug.contextViewRestoreUnavailable')}
                  </Text>
                ) : null}
              </>
            }
          />
        )
      })}
    </div>
  )
}

function buildContextViewSummary(
  contextView: ChatSessionContextView,
  locale: AppLocale
): Record<string, any> {
  return {
    id: contextView.id,
    parentViewId: contextView.parentViewId,
    trigger: contextView.trigger,
    profile: contextView.pipeline.profile,
    model: contextView.model,
    sourceKinds: contextView.sourceGraph.sources.length,
    sourceMessages: contextView.sourceMessageCount,
    coveredMessages: contextView.coveredMessageCount,
    removedMessages: contextView.removedMessages,
    keptRecentTurns: contextView.keptRecentTurns,
    protectedEvidence: contextView.protectedEvidenceIds.length,
    droppedRanges: contextView.droppedRanges.length,
    passes: contextView.passes,
    targetPercent: contextView.targetPercent,
    estimatedBefore: `${formatExactNumber(locale, contextView.estimatedBefore.estimatedTokens)} tokens · ${contextView.estimatedBefore.percent.toFixed(1)}%`,
    estimatedAfter: `${formatExactNumber(locale, contextView.estimatedAfter.estimatedTokens)} tokens · ${contextView.estimatedAfter.percent.toFixed(1)}%`,
    usageSource: contextView.usageSource,
  }
}

function buildContextViewDiff(
  contextView: ChatSessionContextView,
  contextViews: ChatSessionContextView[]
): Record<string, any> {
  const previousView =
    toNullable((contextView.parentViewId
      ? contextViews.find((view) => view.id === contextView.parentViewId)
      : null) ??
    contextViews
      .filter((view) => view.id !== contextView.id && view.createdAt < contextView.createdAt)
      .sort((left, right) => right.createdAt - left.createdAt)[0])

  if (!previousView) {
    return {
      currentViewId: contextView.id,
      previousViewId: null,
      status: 'no-previous-view',
    }
  }

  const currentEvidence = new Set(contextView.evidenceLedger.map((record) => record.id))
  const previousEvidence = new Set(previousView.evidenceLedger.map((record) => record.id))
  const addedEvidence = [...currentEvidence].filter((id) => !previousEvidence.has(id))
  const removedEvidence = [...previousEvidence].filter((id) => !currentEvidence.has(id))

  return {
    currentViewId: contextView.id,
    previousViewId: previousView.id,
    estimatedTokensDelta:
      contextView.estimatedAfter.estimatedTokens - previousView.estimatedAfter.estimatedTokens,
    percentDelta: +(
      contextView.estimatedAfter.percent - previousView.estimatedAfter.percent
    ).toFixed(2),
    sourceMessageCountDelta: contextView.sourceMessageCount - previousView.sourceMessageCount,
    coveredMessageCountDelta: contextView.coveredMessageCount - previousView.coveredMessageCount,
    removedMessagesDelta: contextView.removedMessages - previousView.removedMessages,
    keptRecentTurnsDelta: contextView.keptRecentTurns - previousView.keptRecentTurns,
    evidenceCountDelta: contextView.evidenceLedger.length - previousView.evidenceLedger.length,
    retrievalHandleCountDelta:
      contextView.retrievalHandles.length - previousView.retrievalHandles.length,
    droppedRangeCountDelta: contextView.droppedRanges.length - previousView.droppedRanges.length,
    protectedEvidenceCountDelta:
      contextView.protectedEvidenceIds.length - previousView.protectedEvidenceIds.length,
    addedEvidenceIds: addedEvidence.slice(0, 12),
    removedEvidenceIds: removedEvidence.slice(0, 12),
  }
}

function buildOverviewMetrics(
  contextView: ChatSessionContextView,
  locale: AppLocale
): ContextOSMetricItem[] {
  return [
    {
      label: translateMessage(locale, 'debug.contextViewPipeline'),
      value: contextView.pipeline.profile,
      detail: `${contextView.pipeline.stages.length} stages`,
    },
    {
      label: translateMessage(locale, 'debug.contextViewEvidenceLedger'),
      value: contextView.evidenceLedger.length,
      detail: `${contextView.protectedEvidenceIds.length} pinned`,
    },
    {
      label: translateMessage(locale, 'debug.contextViewRetrievalHandles'),
      value: contextView.retrievalHandles.length,
    },
    {
      label: translateMessage(locale, 'debug.contextViewDroppedRanges'),
      value: contextView.droppedRanges.length,
    },
  ]
}

function buildContextViewContent(
  contextView: ChatSessionContextView,
  locale: AppLocale,
  contextViews: ChatSessionContextView[],
  restoreControls: ContextViewRestoreControls = {}
): ReactNode {
  const blocks = [
    renderSection(
      translateMessage(locale, 'debug.contextOSOverview'),
      <ContextOSMetricGrid items={buildOverviewMetrics(contextView, locale)} />,
      `${contextView.id}-os-overview`
    ),
    renderSection(
      translateMessage(locale, 'debug.contextViewSummary'),
      renderValueBlock(buildContextViewSummary(contextView, locale)),
      `${contextView.id}-summary`
    ),
    renderSection(
      translateMessage(locale, 'debug.contextViewDiff'),
      renderValueBlock(buildContextViewDiff(contextView, contextViews)),
      `${contextView.id}-diff`
    ),
    renderSection(
      translateMessage(locale, 'debug.contextViewSourceGraph'),
      renderValueBlock(contextView.sourceGraph),
      `${contextView.id}-source-graph`
    ),
    renderSection(
      translateMessage(locale, 'debug.contextViewPipeline'),
      <div className={styles.contextSectionStack}>
        <ContextOSPipelineStages stages={contextView.pipeline.stages} />
        {renderValueBlock(contextView.pipeline)}
      </div>,
      `${contextView.id}-pipeline`
    ),
    renderSection(
      translateMessage(locale, 'debug.contextViewTokenStats'),
      renderValueBlock(contextView.tokenStats),
      `${contextView.id}-token-stats`
    ),
    renderSection(
      translateMessage(locale, 'debug.contextViewRollbackMeta'),
      renderValueBlock(contextView.rollbackMeta),
      `${contextView.id}-rollback`
    ),
    renderSection(
      translateMessage(locale, 'debug.contextViewVersions'),
      renderContextViewVersions(contextViews, contextView, locale, restoreControls),
      `${contextView.id}-versions`
    ),
    renderSection(
      translateMessage(locale, 'debug.contextViewDroppedRanges'),
      !contextView.droppedRanges.isEmpty ? (
        renderValueBlock(contextView.droppedRanges)
      ) : (
        <Paragraph spacing="none" className={contextStyles.empty}>
          {translateMessage(locale, 'debug.noData')}
        </Paragraph>
      ),
      `${contextView.id}-dropped`
    ),
    renderSection(
      translateMessage(locale, 'debug.contextViewDebugTrace'),
      !contextView.debugTrace.isEmpty ? (
        renderValueBlock(contextView.debugTrace)
      ) : (
        <Paragraph spacing="none" className={contextStyles.empty}>
          {translateMessage(locale, 'debug.noData')}
        </Paragraph>
      ),
      `${contextView.id}-debug-trace`
    ),
    renderSection(
      translateMessage(locale, 'debug.contextViewEvidenceLedger'),
      renderEvidenceCards(contextView, locale),
      `${contextView.id}-evidence`
    ),
    renderSection(
      translateMessage(locale, 'debug.contextViewRetrievalHandles'),
      renderRetrievalHandles(contextView, locale),
      `${contextView.id}-handles`
    ),
    renderSection(
      translateMessage(locale, 'debug.contextViewCompactedMessages'),
      renderValueBlock(contextView.messages),
      `${contextView.id}-messages`
    ),
  ]

  return renderBlocks(blocks, locale)
}

function buildContextViewDescription(
  contextView: ChatSessionContextView,
  locale: AppLocale
): string {
  return translateMessage(locale, 'debug.contextViewDescription', {
    profile: contextView.pipeline.profile,
    evidence: contextView.evidenceLedger.length,
    handles: contextView.retrievalHandles.length,
    removed: contextView.removedMessages,
  })
}

function buildContextViewDownloadText(
  contextView: ChatSessionContextView,
  locale: AppLocale,
  contextViews: ChatSessionContextView[] = [],
  retrievalIndexDiagnostics: Nullable<ChatContextRetrievalIndexDiagnostics> = null,
  activeContextGovernanceReport: Nullable<ActiveContextGovernanceReport> = null
): string {
  return [
    `# ${translateMessage(locale, 'debug.contextViewTitle')}`,
    formatDebugValue({
      summary: buildContextViewSummary(contextView, locale),
      diff: buildContextViewDiff(contextView, contextViews),
      sourceGraph: contextView.sourceGraph,
      pipeline: contextView.pipeline,
      tokenStats: contextView.tokenStats,
      rollbackMeta: contextView.rollbackMeta,
      protectedEvidenceIds: contextView.protectedEvidenceIds,
      droppedRanges: contextView.droppedRanges,
      debugTrace: contextView.debugTrace,
      evidenceLedger: contextView.evidenceLedger,
      retrievalHandles: contextView.retrievalHandles,
      retrievalIndexDiagnostics,
      activeContextGovernanceReport,
      messages: contextView.messages,
    }),
  ].join('\n\n')
}

function buildContextViewItem(
  contextView: ChatSessionContextView,
  locale: AppLocale,
  contextViews: ChatSessionContextView[] = [],
  onRestoreContextView?: (viewId: string) => void | Promise<any>,
  activeContextViewId?: LooseOptional<string>
): DisclosureItem {
  return {
    id: contextView.id,
    timestamp: contextView.createdAt,
    tone: 'success',
    title: translateMessage(locale, 'debug.contextViewTitle'),
    description: buildContextViewDescription(contextView, locale),
    content: buildContextViewContent(contextView, locale, contextViews, {
      activeViewId: activeContextViewId,
      onRestore: onRestoreContextView,
    }),
  }
}

export { buildContextViewDownloadText, buildContextViewItem }
