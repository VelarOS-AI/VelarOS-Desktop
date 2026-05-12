import type { ReactElement } from 'react'
import { CaretDownIcon } from '@phosphor-icons/react'
import { Button } from '@/components/ui'
import { useSessionWorkspace } from '@/hooks/workspace/useSessionWorkspace'
import { useRendererPreferences } from '@/hooks/app/provider/AppConfigProvider'
import { useI18n } from '@/i18n'
import { WorkspaceSessionAddButton } from './WorkspaceSessionAddButton'
import { WorkspaceSessionFlyout } from './WorkspaceSessionFlyout'
import {
  getBrowserWorkspaceLabel,
  getWorkspaceRootDisplayName,
  normalizeBrowserWorkspaceUrls,
  type WorkspaceSessionControlProps,
  sortWorkspaceRoots,
} from './workspaceSessionControl.shared'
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
            type="button"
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
  blockLayout = false,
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
  const browserSiteContext = overview?.browserSiteContext ?? null
  const browserSiteUrls = normalizeBrowserWorkspaceUrls([
    browserSiteContext?.url ?? null,
    ...persistedWorkspace.browserSiteUrls,
  ])

  const { debugFeaturesEnabled } = useRendererPreferences()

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
    debugLabel: debugFeaturesEnabled ? sessionId : undefined,
  }
  const shouldRenderAddOnly =
    !readOnly &&
    mode === 'add-only' &&
    userWorkspaceRoots.length === 0 &&
    !browserSiteContext &&
    browserSiteUrls.length === 0

  if (shouldRenderAddOnly) {
    return (
      <div className={`${styles.root} ${blockLayout ? styles.rootBlock : ''}`.trim()}>
        <WorkspaceSessionAddButton
          className={blockLayout ? styles.addOnlyFullWidth : undefined}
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
    <div className={`${styles.root} ${blockLayout ? styles.rootBlock : ''}`.trim()}>
      <div className={`${styles.control} ${variant === 'plain' ? styles.controlPlain : ''}`}>
        <WorkspaceSessionFlyout
          readOnly={readOnly}
          variant={variant}
          workspace={flyoutWorkspace}
          onSelectRoot={(path) => {
            if (readOnly) {
              return
            }

            void (async () => {
              const shouldSwitchRoot = activeRootEntry?.path !== path
              if (browserSiteContext) {
                await leaveBrowserSite()
              }
              if (shouldSwitchRoot) {
                await setActiveRoot(path)
              }
            })().catch(() => undefined)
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
