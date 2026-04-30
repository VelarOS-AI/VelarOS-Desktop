import React from 'react'
import { CaretDownIcon, CheckIcon } from '@phosphor-icons/react'
import { Button, ScrollArea, Stack } from '@/components/ui'
import { useI18n } from '@/i18n'
import {
  getBrowserWorkspaceLabel,
  getWorkspaceRootDisplayName,
  getWorkspaceSourceLabel,
  type WorkspaceSessionControlVariant,
  type WorkspaceSessionFlyoutMenuState,
  type WorkspaceSessionFlyoutWorkspaceState,
} from './workspaceSessionControl.shared'
import styles from '@/styles/WorkspaceSessionControl.module.css'

interface WorkspaceSessionFlyoutProps {
  menu: WorkspaceSessionFlyoutMenuState
  readOnly?: boolean
  variant?: WorkspaceSessionControlVariant
  workspace: WorkspaceSessionFlyoutWorkspaceState
  onSelectRoot: (path: string) => void
}

export function WorkspaceSessionFlyout({
  menu,
  readOnly = false,
  variant = 'default',
  workspace,
  onSelectRoot,
}: WorkspaceSessionFlyoutProps): React.ReactElement {
  const { t } = useI18n()
  const { open, openMenu, setOpen } = menu
  const {
    activeBrowserSiteContext,
    activeRootEntry,
    activeRootLabel,
    error,
    isMutating,
    workspaceRoots,
  } = workspace

  return (
    <div className={styles.flyout} onMouseEnter={readOnly ? undefined : openMenu}>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className={`${styles.trigger} ${variant === 'plain' ? styles.triggerPlain : ''}`}
        aria-disabled={readOnly}
      >
        <span className={styles.triggerLabel}>{activeRootLabel}</span>
        {!!activeBrowserSiteContext && (
          <span className={`${styles.sourceTag} ${styles.sourceTagBrowser}`}>
            {t('workspace.browserSite')}
          </span>
        )}
        {!activeBrowserSiteContext && !!activeRootEntry && (
          <span
            className={`${styles.sourceTag} ${activeRootEntry.source === 'session' ? styles.sourceTagSession : styles.sourceTagProject}`}
          >
            {getWorkspaceSourceLabel(activeRootEntry, t)}
          </span>
        )}
        {!readOnly && <CaretDownIcon size={14} />}
      </Button>

      {open && !readOnly && (
        <div className={styles.content} onMouseEnter={openMenu}>
          <ScrollArea className={styles.list}>
            <Stack gap="xs">
              {activeBrowserSiteContext && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className={styles.rootItem}
                  disabled
                  title={activeBrowserSiteContext.url}
                >
                  <span className={styles.rootMain}>
                    <span className={styles.rootName}>
                      {getBrowserWorkspaceLabel(activeBrowserSiteContext.url)}
                    </span>
                    <span className={`${styles.sourceTag} ${styles.sourceTagBrowser}`}>
                      {t('workspace.browserSite')}
                    </span>
                  </span>

                  <span className={styles.activeTag}>
                    <CheckIcon size={12} weight="bold" />
                  </span>
                </Button>
              )}

              {workspaceRoots.map((root) => (
                <Button
                  key={root.path}
                  type="button"
                  variant="ghost"
                  size="sm"
                  className={styles.rootItem}
                  disabled={isMutating || root.active}
                  title={root.path}
                  onClick={() => {
                    setOpen(false)
                    onSelectRoot(root.path)
                  }}
                >
                  <span className={styles.rootMain}>
                    <span className={styles.rootName}>{getWorkspaceRootDisplayName(root)}</span>
                    <span
                      className={`${styles.sourceTag} ${root.source === 'session' ? styles.sourceTagSession : styles.sourceTagProject}`}
                    >
                      {getWorkspaceSourceLabel(root, t)}
                    </span>
                  </span>

                  {root.active && (
                    <span className={styles.activeTag}>
                      <CheckIcon size={12} weight="bold" />
                    </span>
                  )}
                </Button>
              ))}

              {!workspaceRoots.length && <p className={styles.emptyText}>{t('workspace.empty')}</p>}
              {error && <p className={styles.errorText}>{error}</p>}
            </Stack>
          </ScrollArea>
        </div>
      )}
    </div>
  )
}
