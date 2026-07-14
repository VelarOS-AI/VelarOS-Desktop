import type { ReactElement } from 'react'

import type { ChatSuggestionItem } from '@velaros/core/types'
import { Stack } from '@velaros/ui/primitives/layout/Stack'

import { VelarSailMark } from '@components/brand'
import { WorkspaceSessionControl } from '@components/business/workspace/WorkspaceSessionControl'
import type { WorkspaceSessionControlProps } from '@components/business/workspace/workspaceSessionControl.shared'
import { useI18n } from '@/i18n'

import styles from '@/styles/components/chat/panes/EmptyState.module.css'

interface EmptyStateProps {
  sessionId: string
  refreshKey?: number
  showWorkspaceControl?: boolean
  workspaceControl?: Pick<
    WorkspaceSessionControlProps,
    | 'browserStartPageActive'
    | 'mode'
    | 'onCloseBrowserStartPage'
    | 'onOpenBrowserStartPage'
    | 'readOnly'
    | 'showAddButton'
    | 'variant'
  >
  suggestions?: ChatSuggestionItem[]
  onSelectSuggestion?: (id: string) => void
}

export const EmptyState = ({
  sessionId,
  refreshKey,
  showWorkspaceControl = true,
  workspaceControl,
  suggestions = [],
  onSelectSuggestion,
}: EmptyStateProps): ReactElement => {
  const { t } = useI18n()

  return (
    <Stack className={styles.root} align="center" gap="lg">
      <VelarSailMark
        className={styles.brandMark}
        motion="steady"
        size="splash"
        windLineMotion="slide"
      />
      {showWorkspaceControl && (
        <WorkspaceSessionControl
          sessionId={sessionId}
          refreshKey={refreshKey}
          mode={workspaceControl?.mode ?? 'default'}
          browserStartPageActive={workspaceControl?.browserStartPageActive}
          onCloseBrowserStartPage={workspaceControl?.onCloseBrowserStartPage}
          onOpenBrowserStartPage={workspaceControl?.onOpenBrowserStartPage}
          readOnly={workspaceControl?.readOnly}
          showAddButton={workspaceControl?.showAddButton}
          variant={workspaceControl?.variant}
        />
      )}
      {!suggestions.isEmpty && !!onSelectSuggestion && (
        <section className={styles.promptSection} aria-label={t('chat.memorySuggestionsTitle')}>
          <div className={styles.promptSectionHeader}>
            <span className={styles.promptSectionTitle}>{t('chat.memorySuggestionsTitle')}</span>
          </div>
          <div className={styles.promptRow}>
            {suggestions.map((suggestion) => (
              <button
                key={suggestion.id}
                type="button"
                className={styles.promptCard}
                onClick={() => onSelectSuggestion(suggestion.id)}
              >
                <span className={styles.promptBody}>
                  <span className={styles.promptTitle}>{suggestion.title}</span>
                  <span className={styles.promptText}>{suggestion.prompt}</span>
                </span>
              </button>
            ))}
          </div>
        </section>
      )}
    </Stack>
  )
}
