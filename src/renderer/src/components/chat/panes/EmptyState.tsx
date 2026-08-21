import { useSessionEngineBinding } from '@mods/agent-engines/renderer/hooks/useSessionEngineBinding'
import type { ChatSuggestionItem } from '@velaros-ai/agent/protocol'
import { isEmpty } from '@velaros-ai/core'
import { Stack } from '@velaros-ai/ui/primitives/layout/Stack'
import type { ReactElement } from 'react'

import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { getAgentEngineDisplayName } from '@components/brand'
import { getWorkspaceSpaceDescriptor, WorkspaceSpaceIcon } from '@components/business/workspace'
import { WorkspaceSessionControl } from '@components/business/workspace/WorkspaceSessionControl'
import type { WorkspaceSessionControlProps } from '@components/business/workspace/workspaceSessionControl.shared'
import { useI18n } from '@/i18n'

import styles from '@/styles/components/chat/panes/EmptyState.module.css'

interface EmptyStateProps {
  sessionId: string
  workspaceSpace: WorkspaceSpaceKind
  compact?: boolean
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
  workspaceSpace,
  compact = false,
  refreshKey,
  showWorkspaceControl = true,
  workspaceControl,
  suggestions = [],
  onSelectSuggestion,
}: EmptyStateProps): ReactElement => {
  const { t } = useI18n()
  const workspaceDescriptor = getWorkspaceSpaceDescriptor(workspaceSpace)
  // 绑了执行体的会话：标题**点名那一家**，眉标与副标题一起去掉——「开发引擎」和
  // 「使用 ChatGPT 或 Claude 接管项目开发」在这里都是同一句话的第二、第三遍，而用户已经站在里面了。
  const engineBinding = useSessionEngineBinding(sessionId)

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
          {!engineBinding && (
            <div className={styles.workspaceLabel}>
              <span aria-hidden="true">
                <WorkspaceSpaceIcon space={workspaceSpace} size={13} />
              </span>
              <span>{t(workspaceDescriptor.labelKey)}</span>
            </div>
          )}
          <h1 className={styles.title}>
            {engineBinding
              ? t('workspace.engineStartTitleNamed', {
                  name: getAgentEngineDisplayName(engineBinding.engineId),
                })
              : t(workspaceDescriptor.startTitleKey)}
          </h1>
          {!engineBinding && (
            <p className={styles.subtitle}>{t(workspaceDescriptor.hintKey)}</p>
          )}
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
    </Stack>
  )
}
