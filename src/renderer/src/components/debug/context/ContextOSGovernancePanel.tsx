import { Button } from '@velaros/ui/primitives/buttons/Button'
import { Paragraph } from '@velaros/ui/primitives/display/Paragraph'
import { Text } from '@velaros/ui/primitives/display/Text'
import type { ReactElement } from 'react'

import type {
  ActiveContextGovernanceDecision,
  ActiveContextGovernanceReport,
  ActiveContextGovernanceSuggestion,
  AppLocale,
} from '@velaros/core/types'
import { translateMessage } from '@/i18n'

import { ContextOSMetricGrid } from './ContextOSMetricGrid'
import { ContextOSRecordCard } from './ContextOSRecordCard'
import { ContextOSSubsection } from './ContextOSSubsection'

import styles from '@/styles/components/debug/panel/ContextOSPanel.module.css'

export interface ContextOSGovernanceControls {
  report?: LooseOptional<ActiveContextGovernanceReport>
  pendingSuggestionIds?: string[]
  onDecision?: (
    suggestion: ActiveContextGovernanceSuggestion,
    decision: ActiveContextGovernanceDecision
  ) => void | Promise<any>
}

function getGovernanceAcceptLabel(
  suggestion: ActiveContextGovernanceSuggestion,
  locale: AppLocale
): string {
  switch (suggestion.action) {
    case 'suggest-archive': {
      return translateMessage(locale, 'debug.contextGovernanceArchiveSuggestion')
    }
    case 'suggest-complete': {
      return translateMessage(locale, 'debug.contextGovernanceCompleteSuggestion')
    }
    default: {
      return translateMessage(locale, 'debug.contextGovernanceAccept')
    }
  }
}

export function ContextOSGovernancePanel({
  controls,
  locale,
}: {
  controls: ContextOSGovernanceControls
  locale: AppLocale
}): ReactElement {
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
    <div className={styles.sectionStack}>
      <ContextOSMetricGrid
        items={[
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
        ]}
      />

      {!actionableSuggestions.isEmpty ? (
        <div className={styles.recordList}>
          {actionableSuggestions.map((suggestion) => {
            const isPending = pendingIds.has(suggestion.id)
            return (
              <ContextOSRecordCard
                key={suggestion.id}
                title={suggestion.title}
                badge={suggestion.action}
                meta={`${suggestion.kind} · ${suggestion.severity} · score ${suggestion.score.toFixed(2)}`}
                summary={suggestion.reason}
                actions={
                  <>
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
                  </>
                }
              />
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

export function ContextOSGovernanceSubsection({
  controls,
  locale,
}: {
  controls: ContextOSGovernanceControls
  locale: AppLocale
}): ReactElement {
  return (
    <ContextOSSubsection title={translateMessage(locale, 'debug.contextGovernancePlane')}>
      <ContextOSGovernancePanel controls={controls} locale={locale} />
    </ContextOSSubsection>
  )
}
