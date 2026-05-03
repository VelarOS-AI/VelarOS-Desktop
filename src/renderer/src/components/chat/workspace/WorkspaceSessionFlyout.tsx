import React, { useState } from 'react'
import { CaretDownIcon, CheckIcon } from '@phosphor-icons/react'
import { AnchoredPopover, Button, ScrollArea, Stack } from '@/components/ui'
import { useI18n } from '@/i18n'
import {
  getBrowserWorkspaceLabel,
  getWorkspaceRootDisplayName,
  getWorkspaceSourceLabel,
  type WorkspaceSessionControlVariant,
  type WorkspaceSessionFlyoutWorkspaceState,
} from './workspaceSessionControl.shared'
import styles from '@/styles/WorkspaceSessionControl.module.css'

interface WorkspaceSessionFlyoutProps {
  readOnly?: boolean
  variant?: WorkspaceSessionControlVariant
  workspace: WorkspaceSessionFlyoutWorkspaceState
  onSelectRoot: (path: string) => void
  onSelectBrowserSite: (url: string) => void
}

export function WorkspaceSessionFlyout({
  readOnly = false,
  variant = 'default',
  workspace,
  onSelectRoot,
  onSelectBrowserSite,
}: WorkspaceSessionFlyoutProps): React.ReactElement {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const {
    activeBrowserSiteContext,
    activeRootEntry,
    activeRootLabel,
    browserSiteUrls,
    error,
    isMutating,
    workspaceRoots,
  } = workspace

  const trigger = (anchorProps?: React.ComponentPropsWithoutRef<'button'>): React.ReactElement => (
    <Button
      {...anchorProps}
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
  )

  const content = (
    <ScrollArea className={styles.list}>
      <Stack gap="xs">
        {browserSiteUrls.map((url) => {
          const active = activeBrowserSiteContext?.url === url

          return (
            <Button
              key={url}
              type="button"
              variant="ghost"
              size="sm"
              className={styles.rootItem}
              disabled={isMutating || active}
              title={url}
              onClick={() => {
                setOpen(false)
                onSelectBrowserSite(url)
              }}
            >
              <span className={styles.rootMain}>
                <span className={styles.rootName}>{getBrowserWorkspaceLabel(url)}</span>
                <span className={`${styles.sourceTag} ${styles.sourceTagBrowser}`}>
                  {t('workspace.browserSite')}
                </span>
              </span>

              {active && (
                <span className={styles.activeTag}>
                  <CheckIcon size={12} weight="bold" />
                </span>
              )}
            </Button>
          )
        })}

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

        {!browserSiteUrls.length && !workspaceRoots.length && (
          <p className={styles.emptyText}>{t('workspace.empty')}</p>
        )}
        {error && <p className={styles.errorText}>{error}</p>}
      </Stack>
    </ScrollArea>
  )

  if (readOnly) {
    return <div className={styles.flyout}>{trigger()}</div>
  }

  return (
    <AnchoredPopover
      open={open}
      onOpenChange={setOpen}
      anchorClassName={styles.flyout}
      className={styles.content}
      side="bottom"
      align="start"
      sideOffset={10}
      widthStrategy="adaptive"
      anchor={({ getAnchorProps }) =>
        trigger(
          getAnchorProps<HTMLButtonElement>({
            disabled: isMutating,
          })
        )
      }
    >
      {content}
    </AnchoredPopover>
  )
}
