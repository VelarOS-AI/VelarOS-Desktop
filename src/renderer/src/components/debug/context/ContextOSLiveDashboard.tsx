import type { ReactElement } from 'react'

import type {
  ActiveContextGovernanceDecision,
  ActiveContextGovernanceReport,
  ActiveContextGovernanceSuggestion,
  AppLocale,
  ChatContextRetrievalIndexDiagnostics,
} from '@velaros/core/types'

import { formatTraceTimestamp } from '@utils/chat/chatTrace.utils'
import { translateMessage } from '@/i18n'

import {
  type ContextOSGovernanceControls,
  ContextOSGovernanceSubsection,
} from './ContextOSGovernancePanel'
import { ContextOSRetrievalSubsection } from './ContextOSRetrievalPanel'

import styles from '@/styles/components/debug/panel/ContextOSPanel.module.css'

interface ContextOSLiveDashboardProps {
  locale: AppLocale
  retrievalIndexDiagnostics?: LooseOptional<ChatContextRetrievalIndexDiagnostics>
  activeContextGovernanceReport?: LooseOptional<ActiveContextGovernanceReport>
  pendingGovernanceSuggestionIds?: string[]
  onApplyGovernanceDecision?: (
    suggestion: ActiveContextGovernanceSuggestion,
    decision: ActiveContextGovernanceDecision
  ) => void | Promise<any>
}

export function ContextOSLiveDashboard({
  locale,
  retrievalIndexDiagnostics = null,
  activeContextGovernanceReport = null,
  pendingGovernanceSuggestionIds = [],
  onApplyGovernanceDecision,
}: ContextOSLiveDashboardProps): ReactElement | null {
  if (!retrievalIndexDiagnostics && !activeContextGovernanceReport) return null

  const timestamp =
    activeContextGovernanceReport?.generatedAt ??
    retrievalIndexDiagnostics?.builtAt ??
    Date.now()

  const governanceControls: ContextOSGovernanceControls = {
    report: activeContextGovernanceReport,
    pendingSuggestionIds: pendingGovernanceSuggestionIds,
    onDecision: onApplyGovernanceDecision,
  }

  return (
    <section className={styles.liveDashboard} aria-label={translateMessage(locale, 'debug.contextOSLiveTitle')}>
      <div className={styles.liveHeader}>
        <div className={styles.liveHeaderCopy}>
          <div className={styles.liveTitle}>{translateMessage(locale, 'debug.contextOSLiveTitle')}</div>
          <div className={styles.liveDescription}>
            {translateMessage(locale, 'debug.contextOSLiveDescription', {
              suggestions: activeContextGovernanceReport?.suggestions.length ?? 0,
              queries: retrievalIndexDiagnostics?.recentQueries.length ?? 0,
            })}
          </div>
        </div>
        <div className={styles.liveTimestamp}>{formatTraceTimestamp(timestamp, locale)}</div>
      </div>

      <ContextOSGovernanceSubsection controls={governanceControls} locale={locale} />
      <ContextOSRetrievalSubsection
        retrievalIndexDiagnostics={retrievalIndexDiagnostics}
        locale={locale}
      />
    </section>
  )
}
