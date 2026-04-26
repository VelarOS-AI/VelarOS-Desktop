import React from 'react'
import { CaretDownIcon, CheckIcon } from '@phosphor-icons/react'
import { Button, ScrollArea, Stack } from '@/components/ui'
import { useI18n } from '@/i18n'
import {
  getWorkspaceLabel,
  getWorkspaceSourceLabel,
  type WorkspaceSessionControlVariant,
  type WorkspaceSessionFlyoutMenuState,
  type WorkspaceSessionFlyoutWorkspaceState,
} from './workspaceSessionControl.shared'
import styles from '@/styles/WorkspaceSessionControl.module.css'

interface WorkspaceSessionFlyoutProps {
  menu: WorkspaceSessionFlyoutMenuState
  variant?: WorkspaceSessionControlVariant
  workspace: WorkspaceSessionFlyoutWorkspaceState
  onSelectRoot: (path: string) => void
}

export function WorkspaceSessionFlyout({
  menu,
  variant = 'default',
  workspace,
  onSelectRoot,
}: WorkspaceSessionFlyoutProps): React.ReactElement {
  const { t } = useI18n()
  const { open, openMenu, setOpen } = menu
  const {
    activeRootEntry,
    activeRootLabel,
    error,
    isMutating,
    workspaceRoots,
  } = workspace

  return (
    <div className={styles.flyout} onMouseEnter={openMenu}>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className={`${styles.trigger} ${variant === 'plain' ? styles.triggerPlain : ''}`}
      >
        <span className={styles.triggerLabel}>{activeRootLabel}</span>
        {!!activeRootEntry && (
          <span
            className={`${styles.sourceTag} ${activeRootEntry.source === 'session' ? styles.sourceTagSession : styles.sourceTagProject}`}
          >
            {getWorkspaceSourceLabel(activeRootEntry, t)}
          </span>
        )}
        <CaretDownIcon size={14} />
      </Button>

      {open && (
        <div className={styles.content} onMouseEnter={openMenu}>
          <ScrollArea className={styles.list}>
            <Stack gap="xs">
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
                    <span className={styles.rootName}>{getWorkspaceLabel(root.path)}</span>
                    <span className={`${styles.sourceTag} ${root.source === 'session' ? styles.sourceTagSession : styles.sourceTagProject}`}>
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

              {!workspaceRoots.length && (
                <p className={styles.emptyText}>{t('workspace.empty')}</p>
              )}
              {error && <p className={styles.errorText}>{error}</p>}
            </Stack>
          </ScrollArea>
        </div>
      )}
    </div>
  )
}
