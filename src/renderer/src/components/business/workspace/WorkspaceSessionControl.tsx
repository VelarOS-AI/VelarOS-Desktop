import { CaretDownIcon } from '@phosphor-icons/react'
import { StyleUtils } from '@utils/style/style.utils'
import type { ReactElement } from 'react'

import { Button } from '@velaros/ui-foundation/buttons/Button'

import { useSessionWorkspace } from '@hooks/workspace/useSessionWorkspace'
import { useWorkspaceSessionRootSwitcher } from '@hooks/workspace/useWorkspaceSessionRootSwitcher'
import { useI18n } from '@/i18n'

import {
  getTopBarControlMainButtonClassName,
  TopBarControlActionGroup,
  TopBarControlFrame,
  TopBarControlMain,
} from '../topbar'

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

const cx = StyleUtils.bindCx(styles)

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
      <TopBarControlFrame plain={variant === 'plain'} accent={variant !== 'plain'}>
        <TopBarControlMain className={cx('flyout')}>
          <Button
            variant="ghost"
            size="sm"
            className={getTopBarControlMainButtonClassName(
              cx('trigger', variant === 'plain' && 'triggerPlain')
            )}
            aria-disabled={readOnly}
            aria-haspopup="menu"
          >
            <span className={styles.triggerLabel}>{activeLabel}</span>
            <span className={`${styles.sourceTag} ${sourceClassName}`}>{sourceLabel}</span>
            {!readOnly && <CaretDownIcon size={14} className={styles.triggerCaret} />}
          </Button>
        </TopBarControlMain>

        {showAddButton && !readOnly && (
          <TopBarControlActionGroup>
            <WorkspaceSessionAddButton
              iconOnly
              label={t('workspace.add')}
              onClick={() => undefined}
            />
          </TopBarControlActionGroup>
        )}
      </TopBarControlFrame>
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
  const browserSiteContext = (toNullable(overview?.browserSiteContext))
  const browserSiteUrls = normalizeBrowserWorkspaceUrls([
    browserSiteContext?.url,
    ...persistedWorkspace.browserSiteUrls,
  ])

  const activeRootEntry = toNullable(workspaceRoots.find((root) => root.active))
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

  const { selectWorkspaceRootAndLeaveBrowserSite } = useWorkspaceSessionRootSwitcher({
    browserSiteContext,
    activeRootPath: activeRootEntry?.path,
    leaveBrowserSite,
    setActiveRoot,
  })

  const shouldRenderAddOnly =
    !readOnly &&
    mode === 'add-only' &&
    userWorkspaceRoots.isEmpty &&
    !browserSiteContext &&
    browserSiteUrls.length === 0

  if (shouldRenderAddOnly) {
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
  }

  return (
    <div className={styles.root}>
      <TopBarControlFrame plain={variant === 'plain'} accent={variant !== 'plain'}>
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
