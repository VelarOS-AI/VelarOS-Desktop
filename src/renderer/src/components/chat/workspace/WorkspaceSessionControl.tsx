import React from 'react'
import { useSessionWorkspace } from '@/hooks/workspace/useSessionWorkspace'
import { useI18n } from '@/i18n'
import { WorkspaceSessionAddButton } from './WorkspaceSessionAddButton'
import { WorkspaceSessionFlyout } from './WorkspaceSessionFlyout'
import { useWorkspaceControlMenu } from './useWorkspaceControlMenu'
import {
  getBrowserWorkspaceLabel,
  getWorkspaceLabel,
  type WorkspaceSessionControlProps,
  sortWorkspaceRoots,
} from './workspaceSessionControl.shared'
import styles from '@/styles/WorkspaceSessionControl.module.css'

export function WorkspaceSessionControl({
  sessionId,
  refreshKey,
  variant = 'default',
  showAddButton = true,
  mode = 'default',
}: WorkspaceSessionControlProps): React.ReactElement {
  const { t } = useI18n()
  const { overview, isLoading, isMutating, error, pickAndAddRoot, setActiveRoot } =
    useSessionWorkspace(sessionId, refreshKey)
  const { open, setOpen, openMenu, scheduleClose } = useWorkspaceControlMenu()
  const allWorkspaceRoots = sortWorkspaceRoots(overview?.workspaceRoots ?? [])
  const userWorkspaceRoots = allWorkspaceRoots.filter((root) => root.source === 'user')
  const workspaceRoots = userWorkspaceRoots.length ? userWorkspaceRoots : allWorkspaceRoots
  const browserSiteContext = overview?.browserSiteContext ?? null

  const activeRootEntry = workspaceRoots.find((root) => root.active) ?? null
  const activeRootLabel = browserSiteContext
    ? getBrowserWorkspaceLabel(browserSiteContext.url)
    : activeRootEntry
      ? getWorkspaceLabel(activeRootEntry.path)
      : t('workspace.select')
  const flyoutWorkspace = {
    activeRootEntry,
    activeBrowserSiteContext: browserSiteContext,
    activeRootLabel,
    error,
    isMutating,
    workspaceRoots,
  }
  const flyoutMenu = {
    open,
    openMenu,
    setOpen,
  }
  const shouldRenderAddOnly =
    mode === 'add-only' && userWorkspaceRoots.length === 0 && !browserSiteContext

  if (shouldRenderAddOnly) {
    return (
      <div className={styles.root}>
        <WorkspaceSessionAddButton
          disabled={isLoading || isMutating}
          label={t('workspace.add')}
          onClick={() => {
            void pickAndAddRoot()
          }}
        />
      </div>
    )
  }

  return (
    <div className={styles.root}>
      <div
        className={`${styles.control} ${variant === 'plain' ? styles.controlPlain : ''}`}
        onMouseLeave={scheduleClose}
      >
        <WorkspaceSessionFlyout
          menu={flyoutMenu}
          variant={variant}
          workspace={flyoutWorkspace}
          onSelectRoot={(path) => {
            void setActiveRoot(path)
          }}
        />

        {showAddButton && (
          <>
            <span className={styles.divider} />

            <WorkspaceSessionAddButton
              disabled={isLoading || isMutating}
              iconOnly
              label={t('workspace.add')}
              onMouseEnter={openMenu}
              onClick={() => {
                void pickAndAddRoot()
              }}
            />
          </>
        )}
      </div>
    </div>
  )
}
