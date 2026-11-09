import type { ChatSuggestionItem } from '@velaros/ipc/protocol'
import type { ReactElement } from 'react'

import { Stack } from '@velaros-ai/ui/primitives/layout/Stack'
import { isEmpty } from '@velaros-ai/velaros/core'

import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { getWorkspaceSpaceDescriptor } from '@/components/business/workspace/workspaceSpaceDescriptors'
import { WorkspaceSpaceIcon } from '@/components/business/workspace/WorkspaceSpaceIcon'
import { useI18n } from '@/i18n/core/I18nContext'

import styles from '@/styles/components/chat/EmptyState.module.css'

interface EmptyStateProps {
  workspaceSpace: WorkspaceSpaceKind
  compact?: boolean
  suggestions?: ChatSuggestionItem[]
  onSelectSuggestion?: (id: string) => void
}

export const EmptyState = ({
  workspaceSpace,
  compact = false,
  suggestions = [],
  onSelectSuggestion,
}: EmptyStateProps): ReactElement => {
  const { t } = useI18n()
  const workspaceDescriptor = getWorkspaceSpaceDescriptor(workspaceSpace)

  return (
    <Stack
      className={styles.root}
      align="center"
      gap="lg"
      data-space={workspaceSpace}
      data-compact={compact}
    >
      <div className={styles.launchRow} data-has-suggestions={!isEmpty(suggestions)}>
        <div className={styles.identity}>
          <div className={styles.workspaceLabel}>
            <span aria-hidden="true">
              <WorkspaceSpaceIcon space={workspaceSpace} size={13} />
            </span>
            <span>{t(workspaceDescriptor.labelKey)}</span>
          </div>
          <h1 className={styles.title}>{t(workspaceDescriptor.startTitleKey)}</h1>
          <p className={styles.subtitle}>{t(workspaceDescriptor.hintKey)}</p>
        </div>
        {!isEmpty(suggestions) && !!onSelectSuggestion && (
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
      </div>
    </Stack>
  )
}
