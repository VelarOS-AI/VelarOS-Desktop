import type { ReactNode } from 'react'

import { Button, Paragraph, Text } from '@velaros/ui-foundation'

import type {
  ActiveContextGovernanceDecision,
  ActiveContextGovernanceReport,
  ActiveContextGovernanceSuggestion,
  AppLocale,
  ChatContextPipelineStageRun,
  ChatContextRetrievalIndexDiagnostics,
  ChatSessionContextView,
} from '@shared/types'
import { formatDebugValue } from '@utils/chat/chatTrace.utils'
import { formatExactNumber } from '@utils/format/numberFormat.utils'
import { translateMessage } from '@/i18n'

import { type DisclosureItem, renderBlocks, renderSection } from '../panel/ChatDebug.shared'

import styles from '@/styles/components/debug/panel/ChatDebugPanel.module.css'

function renderValueBlock(value: unknown): ReactNode {
  return <pre className={styles.code}>{formatDebugValue(value)}</pre>
}

interface ActiveContextGovernanceControls {
  report?: LooseOptional<ActiveContextGovernanceReport>
  pendingSuggestionIds?: string[]
  onDecision?: (
    suggestion: ActiveContextGovernanceSuggestion,
    decision: ActiveContextGovernanceDecision
  ) => void | Promise<unknown>
}

interface ContextViewRestoreControls {
  activeViewId?: LooseOptional<string>
  onRestore?: (viewId: string) => void | Promise<unknown>
}

function formatDebugTimestamp(locale: AppLocale, timestamp: LooseOptional<number>): string {
  return typeof timestamp === 'number' && Number.isFinite(timestamp)
    ? new Date(timestamp).toLocaleString(locale)
    : '-'
}

function formatScore(value: LooseOptional<number>): string {
  return typeof value === 'number' && Number.isFinite(value) ? value.toFixed(3) : '-'
}

function renderMetricGrid(
  items: Array<{ label: string; value: ReactNode; detail?: LooseOptional<string> }>
): ReactNode {
  return (
    <div className={styles.contextMetricGrid}>
      {items.map((item) => (
        <div key={item.label} className={styles.contextMetricCard}>
          <Text className={styles.contextMetricLabel}>{item.label}</Text>
          <Text className={styles.contextMetricValue}>{item.value}</Text>
          {item.detail ? <Text className={styles.contextMetricDetail}>{item.detail}</Text> : null}
        </div>
      ))}
    </div>
  )
}

function renderRetrievalScoreStats(
  scoreStats: ChatContextRetrievalIndexDiagnostics['recentQueries'][number]['scoreStats']
): ReactNode {
  const total = scoreStats.buckets.reduce((count, bucket) => count + bucket.count, 0)

  return (
    <div className={styles.contextScoreBars}>
      {scoreStats.buckets.map((bucket) => {
        const percent = total > 0 ? Math.round((bucket.count / total) * 100) : 0
        return (
          <div key={bucket.label} className={styles.contextScoreBarRow}>
            <Text className={styles.contextScoreBarLabel}>{bucket.label}</Text>
            <div className={styles.contextScoreTrack} aria-hidden>
              <div className={styles.contextScoreFill} style={{ width: `${percent}%` }} />
            </div>
            <Text className={styles.contextScoreBarCount}>{bucket.count}</Text>
          </div>
        )
      })}
    </div>
  )
}

function renderPipelineStageList(stages: ChatContextPipelineStageRun[]): ReactNode {
  return (
    <div className={styles.contextStageList}>
      {stages.map((stage) => {
        const statusClassName =
          stage.status === 'completed'
            ? styles.contextStageCompleted
            : stage.status === 'skipped'
              ? styles.contextStageSkipped
              : styles.contextStagePending

        return (
          <div key={stage.id} className={`${styles.contextStageRow} ${statusClassName}`}>
            <span className={styles.contextStageDot} aria-hidden />
            <div className={styles.contextStageBody}>
              <Text className={styles.contextStageTitle}>{stage.id}</Text>
              <Text className={styles.contextStageMeta}>
                {stage.status}
                {stage.required ? ' · required' : ' · optional'}
                {stage.reason ? ` · ${stage.reason}` : ''}
              </Text>
            </div>
          </div>
        )
      })}
    </div>
  )
}

function renderRetrievalDiagnostics(
  retrievalIndexDiagnostics: Nullable<ChatContextRetrievalIndexDiagnostics>,
  locale: AppLocale
): ReactNode {
  if (!retrievalIndexDiagnostics) {
    return null
  }

  const recentQueries = [...retrievalIndexDiagnostics.recentQueries].slice(-6).reverse()

  return (
    <div className={styles.contextSectionStack}>
      {renderMetricGrid([
        {
          label: translateMessage(locale, 'debug.contextRetrievalFresh'),
          value: retrievalIndexDiagnostics.fresh ? 'fresh' : 'stale',
          detail: retrievalIndexDiagnostics.staleReason,
        },
        {
          label: translateMessage(locale, 'debug.contextRetrievalLoadSource'),
          value: retrievalIndexDiagnostics.lastLoadSource ?? '-',
          detail:
            retrievalIndexDiagnostics.lastBuildDurationMs == null
              ? null
              : `${retrievalIndexDiagnostics.lastBuildDurationMs} ms`,
        },
        {
          label: translateMessage(locale, 'debug.contextRetrievalMessages'),
          value: retrievalIndexDiagnostics.messageCount,
        },
        {
          label: translateMessage(locale, 'debug.contextRetrievalPayloads'),
          value: retrievalIndexDiagnostics.toolPayloadCount,
        },
        {
          label: translateMessage(locale, 'debug.contextRetrievalRecentQueries'),
          value: retrievalIndexDiagnostics.recentQueries.length,
        },
        {
          label: translateMessage(locale, 'debug.contextRetrievalLastBuiltAt'),
          value: formatDebugTimestamp(locale, retrievalIndexDiagnostics.lastBuiltAt),
        },
      ])}

      {recentQueries.length ? (
        <div className={styles.contextRecordList}>
          {recentQueries.map((trace) => (
            <div key={trace.id} className={styles.contextRecordCard}>
              <div className={styles.contextRecordHeader}>
                <Text className={styles.contextRecordTitle}>{trace.normalizedQuery}</Text>
                <Text className={styles.contextRecordBadge}>{trace.kind}</Text>
              </div>
              <Text className={styles.contextRecordMeta}>
                {formatDebugTimestamp(locale, trace.requestedAt)} · matched {trace.matchedCount} ·
                returned {trace.returnedCount} · top {formatScore(trace.topScore)}
              </Text>
              <Text className={styles.contextRecordSummary}>
                {!trace.matchReasons.isEmpty ? trace.matchReasons.join(', ') : trace.query}
              </Text>
              {trace.warning ? (
                <Text className={styles.contextRecordSummary}>{trace.warning}</Text>
              ) : null}
              {renderRetrievalScoreStats(trace.scoreStats)}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  )
}

function renderEvidenceCards(contextView: ChatSessionContextView, locale: AppLocale): ReactNode {
  if (contextView.evidenceLedger.isEmpty) {
    return (
      <Paragraph spacing="none" className={styles.empty}>
        {translateMessage(locale, 'debug.noData')}
      </Paragraph>
    )
  }

  return (
    <div className={styles.contextRecordList}>
      {contextView.evidenceLedger.slice(0, 12).map((record) => (
        <div key={record.id} className={styles.contextRecordCard}>
          <div className={styles.contextRecordHeader}>
            <Text className={styles.contextRecordTitle}>{record.summary}</Text>
            <Text className={styles.contextRecordBadge}>{record.importance}</Text>
          </div>
          <Text className={styles.contextRecordMeta}>
            {record.kind} · {record.lifecycle} · {record.freshness ?? 'unknown'}
          </Text>
          {record.path ? <Text className={styles.contextRecordPath}>{record.path}</Text> : null}
          {record.excerpt ? (
            <pre className={styles.contextRecordExcerpt}>{record.excerpt.truncate(520)}</pre>
          ) : null}
        </div>
      ))}
    </div>
  )
}

function renderRetrievalCards(
  contextView: ChatSessionContextView,
  locale: AppLocale,
  retrievalIndexDiagnostics: Nullable<ChatContextRetrievalIndexDiagnostics>
): ReactNode {
  const handles = !contextView.retrievalHandles.isEmpty ? (
    <div className={styles.contextRecordList}>
      {contextView.retrievalHandles.slice(0, 12).map((handle) => (
        <div key={handle.id} className={styles.contextRecordCard}>
          <div className={styles.contextRecordHeader}>
            <Text className={styles.contextRecordTitle}>{handle.label}</Text>
            <Text className={styles.contextRecordBadge}>{handle.kind}</Text>
          </div>
          <Text className={styles.contextRecordMeta}>
            priority {handle.priority.toFixed(2)} ·{' '}
            {formatExactNumber(locale, handle.estimatedChars)} chars
          </Text>
          <Text className={styles.contextRecordSummary}>{handle.summary}</Text>
        </div>
      ))}
    </div>
  ) : (
    <Paragraph spacing="none" className={styles.empty}>
      {translateMessage(locale, 'debug.noData')}
    </Paragraph>
  )

  return (
    <div className={styles.contextSectionStack}>
      {renderRetrievalDiagnostics(retrievalIndexDiagnostics, locale)}
      {handles}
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
      <Paragraph spacing="none" className={styles.empty}>
        {translateMessage(locale, 'debug.noData')}
      </Paragraph>
    )
  }

  const activeViewId = restoreControls.activeViewId ?? contextView.id
  const versions = [...contextViews].sort((left, right) => right.createdAt - left.createdAt)

  return (
    <div className={styles.contextRecordList}>
      {versions.map((view) => {
        const isActive = view.id === activeViewId
        const canRestore = !isActive && !!restoreControls.onRestore
        return (
          <div key={view.id} className={styles.contextRecordCard}>
            <div className={styles.contextRecordHeader}>
              <Text className={styles.contextRecordTitle}>{view.id}</Text>
              <Text className={styles.contextRecordBadge}>
                {isActive ? translateMessage(locale, 'debug.contextViewActive') : view.trigger}
              </Text>
            </div>
            <Text className={styles.contextRecordMeta}>
              {formatDebugTimestamp(locale, view.createdAt)} · {view.pipeline.profile} · after{' '}
              {view.estimatedAfter.percent.toFixed(1)}%
            </Text>
            <Text className={styles.contextRecordSummary}>
              evidence {view.evidenceLedger.length} · handles {view.retrievalHandles.length} ·
              removed {view.removedMessages} · source {view.sourceMessageCount}
            </Text>
            <div className={styles.contextActionRow}>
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
                <Text className={styles.contextRecordMeta}>
                  {translateMessage(locale, 'debug.contextViewRestoreUnavailable')}
                </Text>
              ) : null}
            </div>
          </div>
        )
      })}
    </div>
  )
}

function getGovernanceAcceptLabel(
  suggestion: ActiveContextGovernanceSuggestion,
  locale: AppLocale
): string {
  if (suggestion.action === 'suggest-archive') {
    return translateMessage(locale, 'debug.contextGovernanceArchiveSuggestion')
  }

  if (suggestion.action === 'suggest-complete') {
    return translateMessage(locale, 'debug.contextGovernanceCompleteSuggestion')
  }

  return translateMessage(locale, 'debug.contextGovernanceAccept')
}

function renderGovernanceSuggestions(
  controls: ActiveContextGovernanceControls,
  locale: AppLocale
): ReactNode {
  const report = controls.report
  if (!report) {
    return (
      <Paragraph spacing="none" className={styles.empty}>
        {translateMessage(locale, 'debug.noData')}
      </Paragraph>
    )
  }

  const pendingIds = new Set(controls.pendingSuggestionIds ?? [])
  const actionableSuggestions = report.suggestions.filter(
    (suggestion) => suggestion.action !== 'keep'
  )

  return (
    <div className={styles.contextSectionStack}>
      {renderMetricGrid([
        {
          label: translateMessage(locale, 'debug.contextGovernanceActive'),
          value: report.activeCount,
          detail: `${translateMessage(locale, 'debug.contextGovernanceBudget')} ${report.maxActiveArtifacts}`,
        },
        {
          label: translateMessage(locale, 'debug.contextGovernanceCompleted'),
          value: report.completedCount,
        },
        {
          label: translateMessage(locale, 'debug.contextGovernanceArchived'),
          value: report.archivedCount,
        },
        {
          label: translateMessage(locale, 'debug.contextGovernanceSuggestions'),
          value: actionableSuggestions.length,
          detail: report.summary,
        },
      ])}

      {!actionableSuggestions.isEmpty ? (
        <div className={styles.contextRecordList}>
          {actionableSuggestions.map((suggestion) => {
            const isPending = pendingIds.has(suggestion.id)
            return (
              <div key={suggestion.id} className={styles.contextRecordCard}>
                <div className={styles.contextRecordHeader}>
                  <Text className={styles.contextRecordTitle}>{suggestion.title}</Text>
                  <Text className={styles.contextRecordBadge}>{suggestion.action}</Text>
                </div>
                <Text className={styles.contextRecordMeta}>
                  {suggestion.kind} · {suggestion.severity} · score {suggestion.score.toFixed(2)}
                </Text>
                <Text className={styles.contextRecordSummary}>{suggestion.reason}</Text>
                <div className={styles.contextActionRow}>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={isPending || !controls.onDecision}
                    onClick={() => {
                      void controls.onDecision?.(suggestion, 'accept')
                    }}
                  >
                    {getGovernanceAcceptLabel(suggestion, locale)}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={isPending || !controls.onDecision}
                    onClick={() => {
                      void controls.onDecision?.(suggestion, 'ignore')
                    }}
                  >
                    {translateMessage(locale, 'debug.contextGovernanceIgnore')}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={isPending || !controls.onDecision}
                    onClick={() => {
                      void controls.onDecision?.(suggestion, 'reject')
                    }}
                  >
                    {translateMessage(locale, 'debug.contextGovernanceReject')}
                  </Button>
                </div>
              </div>
            )
          })}
        </div>
      ) : (
        <Paragraph spacing="none" className={styles.empty}>
          {translateMessage(locale, 'debug.contextGovernanceNoSuggestions')}
        </Paragraph>
      )}
    </div>
  )
}

function buildContextViewSummary(
  contextView: ChatSessionContextView,
  locale: AppLocale
): Record<string, unknown> {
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
): Record<string, unknown> {
  const previousView =
    (<T,>(value: T) => (isPresent(value) ? value : null))((contextView.parentViewId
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

function buildContextViewContent(
  contextView: ChatSessionContextView,
  locale: AppLocale,
  contextViews: ChatSessionContextView[],
  retrievalIndexDiagnostics: Nullable<ChatContextRetrievalIndexDiagnostics>,
  governanceControls: ActiveContextGovernanceControls = {},
  restoreControls: ContextViewRestoreControls = {}
): ReactNode {
  const blocks = [
    renderSection(
      translateMessage(locale, 'debug.contextOSOverview'),
      renderMetricGrid([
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
      ]),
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
        {renderPipelineStageList(contextView.pipeline.stages)}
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
        <Paragraph spacing="none" className={styles.empty}>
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
        <Paragraph spacing="none" className={styles.empty}>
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
      translateMessage(locale, 'debug.contextRetrievalPlane'),
      renderRetrievalCards(contextView, locale, retrievalIndexDiagnostics),
      `${contextView.id}-handles`
    ),
    renderSection(
      translateMessage(locale, 'debug.contextGovernancePlane'),
      renderGovernanceSuggestions(governanceControls, locale),
      `${contextView.id}-governance`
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
  retrievalIndexDiagnostics: Nullable<ChatContextRetrievalIndexDiagnostics> = null,
  activeContextGovernanceReport: Nullable<ActiveContextGovernanceReport> = null,
  pendingGovernanceSuggestionIds: string[] = [],
  onApplyGovernanceDecision?: (
    suggestion: ActiveContextGovernanceSuggestion,
    decision: ActiveContextGovernanceDecision
  ) => void | Promise<unknown>,
  onRestoreContextView?: (viewId: string) => void | Promise<unknown>,
  activeContextViewId?: LooseOptional<string>
): DisclosureItem {
  return {
    id: contextView.id,
    timestamp: contextView.createdAt,
    tone: 'success',
    title: translateMessage(locale, 'debug.contextViewTitle'),
    description: buildContextViewDescription(contextView, locale),
    content: buildContextViewContent(
      contextView,
      locale,
      contextViews,
      retrievalIndexDiagnostics,
      {
        report: activeContextGovernanceReport,
        pendingSuggestionIds: pendingGovernanceSuggestionIds,
        onDecision: onApplyGovernanceDecision,
      },
      {
        activeViewId: activeContextViewId,
        onRestore: onRestoreContextView,
      }
    ),
  }
}

function buildContextOSDiagnosticsItem(
  locale: AppLocale,
  retrievalIndexDiagnostics: Nullable<ChatContextRetrievalIndexDiagnostics> = null,
  activeContextGovernanceReport: Nullable<ActiveContextGovernanceReport> = null,
  pendingGovernanceSuggestionIds: string[] = [],
  onApplyGovernanceDecision?: (
    suggestion: ActiveContextGovernanceSuggestion,
    decision: ActiveContextGovernanceDecision
  ) => void | Promise<unknown>
): DisclosureItem {
  const timestamp =
    activeContextGovernanceReport?.generatedAt ?? retrievalIndexDiagnostics?.builtAt ?? Date.now()

  return {
    id: `context-os-live-${timestamp}`,
    timestamp,
    tone: !activeContextGovernanceReport?.suggestions.isEmpty ? 'warning' : 'neutral',
    title: translateMessage(locale, 'debug.contextOSLiveTitle'),
    description: translateMessage(locale, 'debug.contextOSLiveDescription', {
      suggestions: activeContextGovernanceReport?.suggestions.length ?? 0,
      queries: retrievalIndexDiagnostics?.recentQueries.length ?? 0,
    }),
    content: renderBlocks(
      [
        renderSection(
          translateMessage(locale, 'debug.contextGovernancePlane'),
          renderGovernanceSuggestions(
            {
              report: activeContextGovernanceReport,
              pendingSuggestionIds: pendingGovernanceSuggestionIds,
              onDecision: onApplyGovernanceDecision,
            },
            locale
          ),
          'context-os-live-governance'
        ),
        renderSection(
          translateMessage(locale, 'debug.contextRetrievalIndexDiagnostics'),
          retrievalIndexDiagnostics ? (
            renderRetrievalDiagnostics(retrievalIndexDiagnostics, locale)
          ) : (
            <Paragraph spacing="none" className={styles.empty}>
              {translateMessage(locale, 'debug.noData')}
            </Paragraph>
          ),
          'context-os-live-retrieval'
        ),
      ],
      locale
    ),
  }
}

export { buildContextOSDiagnosticsItem, buildContextViewDownloadText, buildContextViewItem }
