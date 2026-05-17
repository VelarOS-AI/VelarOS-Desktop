import { CaretDownIcon } from '@phosphor-icons/react'
import type { ReactElement } from 'react'

import { Button } from '@velaros/ui-foundation'

import { useRendererPreferences } from '@hooks/app/provider/AppConfigProvider'
import { useSessionWorkspace } from '@hooks/workspace/useSessionWorkspace'
import { useWorkspaceSessionRootSwitcher } from '@hooks/workspace/useWorkspaceSessionRootSwitcher'
import { useI18n } from '@/i18n'

import { WorkspaceSessionAddButton } from './WorkspaceSessionAddButton'
import {
  getBrowserWorkspaceLabel,
  getWorkspaceRootDisplayName,
  normalizeBrowserWorkspaceUrls,
  sortWorkspaceRoots,
  type WorkspaceSessionControlProps,
} from './workspaceSessionControl.shared'
import { WorkspaceSessionFlyout } from './WorkspaceSessionFlyout'

import styles from '@/styles/components/business/workspace/WorkspaceSessionControl.module.css'

export interface WorkspaceSessionControlPreviewProps {
  activeLabel?: string
  source?: 'project' | 'session' | 'browser'
  variant?: WorkspaceSessionControlProps['variant']
  showAddButton?: boolean
  readOnly?: boolean
}

export function WorkspaceSessionControlPreview({
  activeLabel = 'VelarOS-Desktop',
  source = 'project',
  variant = 'default',
  showAddButton = true,
  readOnly = false,
}: WorkspaceSessionControlPreviewProps): ReactElement {
  const { t } = useI18n()
  const sourceLabel =
    source === 'browser'
      ? t('workspace.browserSite')
      : source === 'session'
        ? t('workspace.sessionRoot')
        : t('workspace.projectRoot')
  const sourceClassName =
    source === 'browser'
      ? styles.sourceTagBrowser
      : source === 'session'
        ? styles.sourceTagSession
        : styles.sourceTagProject

  return (
    <div className={styles.root}>
      <div className={`${styles.control} ${variant === 'plain' ? styles.controlPlain : ''}`}>
        <div className={styles.flyout}>
          <Button
            variant="ghost"
            size="sm"
            className={`${styles.trigger} ${variant === 'plain' ? styles.triggerPlain : ''}`}
            aria-disabled={readOnly}
            aria-haspopup="menu"
          >
            {!readOnly && <CaretDownIcon size={14} className={styles.triggerCaret} />}
            <span className={styles.triggerLabel}>{activeLabel}</span>
            <span className={`${styles.sourceTag} ${sourceClassName}`}>{sourceLabel}</span>
          </Button>
        </div>

        {showAddButton && !readOnly && (
          <WorkspaceSessionAddButton
            iconOnly
            label={t('workspace.add')}
            onClick={() => undefined}
          />
        )}
      </div>
    </div>
  )
}

export function WorkspaceSessionControl({
  sessionId,
  refreshKey,
  variant = 'default',
  showAddButton = true,
  mode = 'default',
  readOnly = false,
}: WorkspaceSessionControlProps): ReactElement {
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
    leaveBrowserSite,
  } = useSessionWorkspace(sessionId, refreshKey)
  const allWorkspaceRoots = sortWorkspaceRoots(overview?.workspaceRoots ?? [])
  const userWorkspaceRoots = allWorkspaceRoots.filter((root) => root.source === 'user')
  const workspaceRoots = allWorkspaceRoots
  const browserSiteContext = (isPresent(overview?.browserSiteContext) ? overview?.browserSiteContext : null)
  const browserSiteUrls = normalizeBrowserWorkspaceUrls([
    browserSiteContext?.url,
    ...persistedWorkspace.browserSiteUrls,
  ])

  const { debugFeaturesEnabled } = useRendererPreferences()

  const activeRootEntry = (<T,>(value: T) => (isPresent(value) ? value : null))(workspaceRoots.find((root) => root.active))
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
    debugLabel: debugFeaturesEnabled ? sessionId : undefined,
  }

  const { selectWorkspaceRootAndLeaveBrowserSite } = useWorkspaceSessionRootSwitcher({
    browserSiteContext,
    activeRootPath: activeRootEntry?.path,
    leaveBrowserSite,
    setActiveRoot,
  })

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
      <div className={`${styles.control} ${variant === 'plain' ? styles.controlPlain : ''}`}>
        <WorkspaceSessionFlyout
          readOnly={readOnly}
          variant={variant}
          workspace={flyoutWorkspace}
          onSelectRoot={(path) => {
            if (readOnly) {
              return
            }

            void selectWorkspaceRootAndLeaveBrowserSite(path).catch(() => undefined)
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
