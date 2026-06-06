import { Button } from '@velaros/ui/primitives/buttons/Button'
import { CaretDownIcon } from '@phosphor-icons/react'
import { StyleUtils } from '@utils/style/style.utils'
import type { ReactElement } from 'react'

import { useWorkspaceSessionControlViewModel } from '@hooks/workspace/useWorkspaceSessionControlViewModel'
import { useI18n } from '@/i18n'

import {
  getTopBarControlMainButtonClassName,
  TopBarControlActionGroup,
  TopBarControlFrame,
  TopBarControlMain,
} from '../topbar'

import { WorkspaceSessionAddButton } from './WorkspaceSessionAddButton'
import { type WorkspaceSessionControlProps } from './workspaceSessionControl.shared'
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
  const {
    t,
    isLoading,
    isMutating,
    flyoutWorkspace,
    shouldRenderAddOnly,
    pickAndAddRoot,
    enterBrowserSite,
    selectWorkspaceRootAndLeaveBrowserSite,
  } = useWorkspaceSessionControlViewModel({
    sessionId,
    refreshKey,
    mode,
    readOnly,
  })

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
          workspace={flyoutWorkspace}
          onSelectRoot={(path) => {
            if (readOnly) return

            void selectWorkspaceRootAndLeaveBrowserSite(path).catch(() => undefined)
          }}
          onSelectBrowserSite={(url) => {
            if (readOnly) return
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
