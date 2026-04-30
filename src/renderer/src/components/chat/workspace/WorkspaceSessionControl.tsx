import React from 'react'
import { useSessionWorkspace } from '@/hooks/workspace/useSessionWorkspace'
import { useI18n } from '@/i18n'
import { WorkspaceSessionAddButton } from './WorkspaceSessionAddButton'
import { WorkspaceSessionFlyout } from './WorkspaceSessionFlyout'
import { useWorkspaceControlMenu } from './useWorkspaceControlMenu'
import {
  getBrowserWorkspaceLabel,
  getWorkspaceRootDisplayName,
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
  readOnly = false,
}: WorkspaceSessionControlProps): React.ReactElement {
  const { t } = useI18n()
  const {
    overview,
    persistedWorkspace,
    isLoading,
    isMutating,
    error,
    pickAndAddRoot,
    setActiveRoot,
    enterBrowserSite,
  } = useSessionWorkspace(sessionId, refreshKey)
  const { open, setOpen, openMenu, scheduleClose } = useWorkspaceControlMenu()
  const allWorkspaceRoots = sortWorkspaceRoots(overview?.workspaceRoots ?? [])
  const userWorkspaceRoots = allWorkspaceRoots.filter((root) => root.source === 'user')
  const workspaceRoots = readOnly
    ? allWorkspaceRoots
    : userWorkspaceRoots.length
      ? userWorkspaceRoots
      : allWorkspaceRoots
  const browserSiteContext = overview?.browserSiteContext ?? null
  const browserSiteUrls = [
    browserSiteContext?.url ?? null,
    ...persistedWorkspace.browserSiteUrls,
  ].filter((url, index, allUrls): url is string => {
    if (!url) {
      return false
    }

    return allUrls.indexOf(url) === index
  })

  const activeRootEntry = workspaceRoots.find((root) => root.active) ?? null
  const activeRootLabel = browserSiteContext
    ? getBrowserWorkspaceLabel(browserSiteContext.url)
    : activeRootEntry
      ? getWorkspaceRootDisplayName(activeRootEntry)
      : t('workspace.select')
  const flyoutWorkspace = {
    activeRootEntry,
    activeBrowserSiteContext: browserSiteContext,
    activeRootLabel,
    browserSiteUrls,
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
    !readOnly &&
    mode === 'add-only' &&
    userWorkspaceRoots.length === 0 &&
    !browserSiteContext &&
    browserSiteUrls.length === 0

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
        onMouseLeave={readOnly ? undefined : scheduleClose}
      >
        <WorkspaceSessionFlyout
          menu={flyoutMenu}
          readOnly={readOnly}
          variant={variant}
          workspace={flyoutWorkspace}
          onSelectRoot={(path) => {
            if (readOnly) {
              return
            }
            void setActiveRoot(path)
          }}
          onSelectBrowserSite={(url) => {
            if (readOnly) {
              return
            }
            void enterBrowserSite(url)
          }}
        />

        {showAddButton && !readOnly && (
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
