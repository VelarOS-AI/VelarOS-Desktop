import { Paragraph } from '@velaros/ui/primitives/display/Paragraph'
import type { ReactElement } from 'react'

import type {
  ActiveContextGovernanceDecision,
  ActiveContextGovernanceReport,
  ActiveContextGovernanceSuggestion,
  ChatContextRetrievalIndexDiagnostics,
} from '@velaros/core/types'
import { useI18n } from '@/i18n'

import type { DisclosureItem } from '../panel/ChatDebug.shared'
import { ChatDebugTimeline } from '../panel/ChatDebugTimeline'
import { ContextOSLiveDashboard } from './ContextOSLiveDashboard'

import styles from '@/styles/components/debug/panel/ContextOSPanel.module.css'

interface ContextOSTabPanelProps {
  timelineItems: DisclosureItem[]
  retrievalIndexDiagnostics?: LooseOptional<ChatContextRetrievalIndexDiagnostics>
  activeContextGovernanceReport?: LooseOptional<ActiveContextGovernanceReport>
  pendingGovernanceSuggestionIds?: string[]
  onApplyGovernanceDecision?: (
    suggestion: ActiveContextGovernanceSuggestion,
    decision: ActiveContextGovernanceDecision
  ) => void | Promise<any>
}

export function ContextOSTabPanel({
  timelineItems,
  retrievalIndexDiagnostics = null,
  activeContextGovernanceReport = null,
  pendingGovernanceSuggestionIds = [],
  onApplyGovernanceDecision,
}: ContextOSTabPanelProps): ReactElement {
  const { locale, t } = useI18n()

  const hasLiveState = !!retrievalIndexDiagnostics || !!activeContextGovernanceReport
  const hasTimeline = timelineItems.length > 0

  if (!hasLiveState && !hasTimeline) {
    return (
      <Paragraph spacing="none" className={styles.empty}>
        —
      </Paragraph>
    )
  }

  return (
    <div className={styles.tabPanel}>
      {hasLiveState ? (
        <ContextOSLiveDashboard
          locale={locale}
          retrievalIndexDiagnostics={retrievalIndexDiagnostics}
          activeContextGovernanceReport={activeContextGovernanceReport}
          pendingGovernanceSuggestionIds={pendingGovernanceSuggestionIds}
          onApplyGovernanceDecision={onApplyGovernanceDecision}
        />
      ) : null}

      {hasTimeline ? (
        <section className={styles.timelineSection} aria-label={t('debug.contextTimelineSection')}>
          {hasLiveState ? (
            <div className={styles.timelineSectionTitle}>{t('debug.contextTimelineSection')}</div>
          ) : null}
          <ChatDebugTimeline items={timelineItems} />
        </section>
      ) : null}
    </div>
  )
}
