import type { ReactElement } from 'react'

import {
  TopBarControlActionGroup,
  TopBarControlFrame,
} from '@velaros-ai/ui/product/layout/TopBarControlFrame'

import { useWorkspaceSessionControlViewModel } from '@/hooks/workspace/useWorkspaceSessionControlViewModel'

import { WorkspaceSessionAddButton } from './WorkspaceSessionAddButton'
import type { WorkspaceSessionControlProps } from './workspaceSessionControl.shared'
import { WorkspaceSessionFlyout } from './WorkspaceSessionFlyout'

import styles from '@/styles/components/business/WorkspaceSessionControl.module.css'

export function WorkspaceSessionControl({
  sessionId,
  space,
  refreshKey,
  variant = 'default',
  showAddButton = true,
  mode = 'default',
  readOnly = false,
  browserStartPageActive = false,
  onCloseBrowserStartPage,
  onOpenBrowserStartPage,
}: WorkspaceSessionControlProps): ReactElement {
  const {
    t,
    isLoading,
    isMutating,
    flyoutWorkspace,
    shouldRenderAddOnly,
    pickAndAddRoot,
    enterBrowserSite,
    setSystemWorkspaceActive,
    selectWorkspaceRootAndLeaveBrowserSite,
  } = useWorkspaceSessionControlViewModel({
    sessionId,
    activeWorkspaceSpace: space,
    refreshKey,
    mode,
    readOnly,
  })
  const displayedWorkspace = browserStartPageActive
    ? {
        ...flyoutWorkspace,
        activeRootEntry: null,
        activeRootLabel: t('workspace.browserSite'),
        isBrowserStartPageActive: true,
        isSystemWorkspaceActive: false,
      }
    : {
        ...flyoutWorkspace,
        isBrowserStartPageActive: false,
      }

  if (shouldRenderAddOnly)
    return (
      <div className={styles.root}>
        <WorkspaceSessionAddButton
          disabled={isLoading || isMutating}
          label={t('workspace.select')}
          onClick={() => {
            void pickAndAddRoot()
          }}
        />
      </div>
    )

  return (
    <div className={styles.root}>
      <TopBarControlFrame plain={variant === 'plain'} accent={variant !== 'plain'}>
        <WorkspaceSessionFlyout
          readOnly={readOnly}
          variant={variant}
          workspace={displayedWorkspace}
          onSelectRoot={(path) => {
            if (readOnly) return

            onCloseBrowserStartPage?.()
            void selectWorkspaceRootAndLeaveBrowserSite(path)
          }}
          onSelectBrowserSite={(url) => {
            if (readOnly) return
            void enterBrowserSite(url)
          }}
          onSelectBrowserStartPage={() => {
            if (readOnly) return
            onOpenBrowserStartPage?.()
          }}
          onSelectSystemWorkspace={() => {
            if (readOnly) return
            onCloseBrowserStartPage?.()
            void setSystemWorkspaceActive()
          }}
        />

        {showAddButton && !readOnly && (
          <TopBarControlActionGroup>
            <WorkspaceSessionAddButton
              disabled={isLoading || isMutating}
              iconOnly
              label={t('workspace.add')}
              onClick={() => {
                void pickAndAddRoot()
              }}
            />
          </TopBarControlActionGroup>
        )}
      </TopBarControlFrame>
    </div>
  )
}
