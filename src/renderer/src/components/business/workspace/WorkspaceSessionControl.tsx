import { CaretDownIcon } from '@phosphor-icons/react'
import type { ReactElement } from 'react'

import { Button } from '@velaros/ui/primitives/buttons/Button'

import { useWorkspaceSessionControlViewModel } from '@hooks/workspace/useWorkspaceSessionControlViewModel'
import { StyleUtils } from '@utils/style/style.utils'
import { useI18n } from '@/i18n'

import {
  getTopBarControlMainButtonClassName,
  TopBarControlActionGroup,
  TopBarControlFrame,
  TopBarControlMain,
} from '../topbar'

import { WorkspaceSessionAddButton } from './WorkspaceSessionAddButton'
import {
  resolveWorkspaceSourceTagLabel,
  type WorkspaceSessionControlProps,
} from './workspaceSessionControl.shared'
import { WorkspaceSessionFlyout } from './WorkspaceSessionFlyout'

import styles from '@/styles/components/business/workspace/WorkspaceSessionControl.module.css'

const cx = StyleUtils.bindCx(styles)

export interface WorkspaceSessionControlPreviewProps {
  activeLabel?: string
  source?: 'project' | 'browser'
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
      : t('workspace.projectRoot')
  const sourceClassName =
    source === 'browser'
      ? styles.sourceTagBrowser
      : styles.sourceTagProject
  const visibleSourceLabel = resolveWorkspaceSourceTagLabel(activeLabel, sourceLabel)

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
            {visibleSourceLabel ? (
              <span className={`${styles.sourceTag} ${sourceClassName}`}>
                {visibleSourceLabel}
              </span>
            ) : null}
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

  if (shouldRenderAddOnly) return (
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
            void selectWorkspaceRootAndLeaveBrowserSite(path).catch(() => undefined)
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
