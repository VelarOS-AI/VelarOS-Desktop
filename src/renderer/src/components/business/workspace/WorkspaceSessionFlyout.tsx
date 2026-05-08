import React, { useState } from 'react'
import { CaretDownIcon, CaretRightIcon, CheckIcon } from '@phosphor-icons/react'
import { Button, CascadingMenu, ScrollArea, Stack } from '@/components/ui'
import { useI18n } from '@/i18n'
import {
  getBrowserWorkspaceLabel,
  getWorkspaceRootDisplayName,
  getWorkspaceSourceLabel,
  isBrowserWorkspaceUrlActive,
  type WorkspaceSessionControlVariant,
  type WorkspaceSessionFlyoutWorkspaceState,
} from './workspaceSessionControl.shared'
import styles from '@/styles/components/business/workspace/WorkspaceSessionControl.module.css'

type WorkspaceDetailKind = 'project' | 'browser'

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
  const [selectedDetailKind, setSelectedDetailKind] = useState<WorkspaceDetailKind | null>(null)
  const {
    activeBrowserSiteContext,
    activeRootEntry,
    activeRootLabel,
    browserSiteUrls,
    error,
    isMutating,
    workspaceRoots,
  } = workspace
  const projectRoots = workspaceRoots.filter((root) => root.source === 'user')
  const sessionRoots = workspaceRoots.filter((root) => root.source === 'session')
  const activeSessionRoot = sessionRoots.find((root) => root.active) ?? sessionRoots[0] ?? null
  const activeDetailKind: WorkspaceDetailKind | null = activeBrowserSiteContext
    ? 'browser'
    : activeRootEntry?.source === 'user'
      ? 'project'
      : null
  const selectedDetailItems =
    selectedDetailKind === 'browser'
      ? browserSiteUrls
      : selectedDetailKind === 'project'
        ? projectRoots
        : []
  const shouldShowDetailPanel = !!selectedDetailKind && selectedDetailItems.length > 0
  const detailPanelLabel =
    selectedDetailKind === 'browser'
      ? t('workspace.browserSite')
      : selectedDetailKind === 'project'
        ? t('workspace.projectRoot')
        : ''

  const setFlyoutOpen = (nextOpen: boolean): void => {
    setOpen(nextOpen)
    setSelectedDetailKind(nextOpen ? activeDetailKind : null)
  }
  const shouldShowTriggerLabel = !!activeBrowserSiteContext || activeRootEntry?.source !== 'session'

  const trigger = (anchorProps?: React.ComponentPropsWithoutRef<'button'>): React.ReactElement => (
    <Button
      {...anchorProps}
      type="button"
      variant="ghost"
      size="sm"
      className={`${styles.trigger} ${variant === 'plain' ? styles.triggerPlain : ''}`}
      aria-disabled={readOnly}
      aria-haspopup="menu"
    >
      {!readOnly && <CaretDownIcon size={14} className={styles.triggerCaret} />}
      {shouldShowTriggerLabel && <span className={styles.triggerLabel}>{activeRootLabel}</span>}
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
    </Button>
  )

  if (readOnly) {
    return <div className={styles.flyout}>{trigger()}</div>
  }

  return (
    <CascadingMenu
      open={open}
      onOpenChange={setFlyoutOpen}
      activeSubmenuId={selectedDetailKind}
      autoCloseOnPointerLeave
      onActiveSubmenuChange={(submenuId) => {
        setSelectedDetailKind(submenuId === 'project' || submenuId === 'browser' ? submenuId : null)
      }}
      onCloseSubmenus={() => setSelectedDetailKind(null)}
      anchorClassName={styles.flyout}
      className={styles.content}
      side="bottom"
      align="start"
      sideOffset={10}
      submenuAlign="top"
      widthStrategy="adaptive"
      style={
        {
          '--cascading-menu-primary-width': '184px',
          '--cascading-menu-submenu-width': '190px',
        } as React.CSSProperties
      }
      anchor={({ getAnchorProps }) =>
        trigger(
          getAnchorProps<HTMLButtonElement>({
            disabled: isMutating,
            onPointerEnter: () => {
              setFlyoutOpen(true)
            },
          })
        )
      }
    >
      {(menu) => (
        <>
          <div {...menu.getPrimaryPanelProps({ role: 'menu' })}>
            {activeSessionRoot && (
              <button
                type="button"
                className={menu.classes.item}
                data-selected={activeSessionRoot.active ? 'true' : undefined}
                role="menuitem"
                aria-current={activeSessionRoot.active ? 'true' : undefined}
                aria-disabled={activeSessionRoot.active}
                disabled={isMutating}
                title={activeSessionRoot.path}
                onPointerEnter={() => menu.openSubmenu(null)}
                onFocus={() => menu.openSubmenu(null)}
                onClick={() => {
                  if (activeSessionRoot.active) {
                    return
                  }

                  menu.close()
                  onSelectRoot(activeSessionRoot.path)
                }}
              >
                <span className={menu.classes.itemLabel}>{t('workspace.sessionRoot')}</span>
                {activeSessionRoot.active && (
                  <CheckIcon size={12} weight="bold" className={menu.classes.check} />
                )}
              </button>
            )}

            {!!projectRoots.length && (
              <button
                type="button"
                {...menu.getSubmenuTriggerProps<HTMLButtonElement>('project', {
                  className: menu.classes.item,
                  role: 'menuitem',
                })}
                disabled={isMutating}
              >
                <span className={menu.classes.itemLabel}>{t('workspace.projectRoot')}</span>
                <span className={menu.classes.count}>{projectRoots.length}</span>
                <CaretRightIcon size={12} className={menu.classes.disclosure} />
              </button>
            )}

            {!!browserSiteUrls.length && (
              <button
                type="button"
                {...menu.getSubmenuTriggerProps<HTMLButtonElement>('browser', {
                  className: menu.classes.item,
                  role: 'menuitem',
                })}
                disabled={isMutating}
              >
                <span className={menu.classes.itemLabel}>{t('workspace.browserSite')}</span>
                <span className={menu.classes.count}>{browserSiteUrls.length}</span>
                <CaretRightIcon size={12} className={menu.classes.disclosure} />
              </button>
            )}

            {!activeSessionRoot && !projectRoots.length && !browserSiteUrls.length && (
              <p className={styles.emptyText}>{t('workspace.empty')}</p>
            )}
            {error && <p className={styles.errorText}>{error}</p>}
          </div>

          {shouldShowDetailPanel && (
            <div {...menu.getSubmenuPanelProps()}>
              <ScrollArea className={styles.list} role="listbox" aria-label={detailPanelLabel}>
                <Stack gap="xs">
                  {selectedDetailKind === 'browser'
                    ? browserSiteUrls.map((url) => {
                        const active = isBrowserWorkspaceUrlActive(
                          activeBrowserSiteContext?.url,
                          url
                        )

                        return (
                          <button
                            key={url}
                            type="button"
                            className={menu.classes.item}
                            data-selected={active ? 'true' : undefined}
                            title={url}
                            role="option"
                            aria-selected={active}
                            aria-disabled={active}
                            disabled={isMutating}
                            onClick={() => {
                              if (active) {
                                return
                              }

                              menu.close()
                              onSelectBrowserSite(url)
                            }}
                          >
                            <span className={menu.classes.itemLabel}>
                              {getBrowserWorkspaceLabel(url)}
                            </span>
                            {active && (
                              <CheckIcon size={12} weight="bold" className={menu.classes.check} />
                            )}
                          </button>
                        )
                      })
                    : projectRoots.map((root) => (
                        <button
                          key={root.path}
                          type="button"
                          className={menu.classes.item}
                          data-selected={root.active ? 'true' : undefined}
                          title={root.path}
                          role="option"
                          aria-selected={root.active}
                          aria-disabled={root.active}
                          disabled={isMutating}
                          onClick={() => {
                            if (root.active) {
                              return
                            }

                            menu.close()
                            onSelectRoot(root.path)
                          }}
                        >
                          <span className={menu.classes.itemLabel}>
                            {getWorkspaceRootDisplayName(root)}
                          </span>
                          {root.active && (
                            <CheckIcon size={12} weight="bold" className={menu.classes.check} />
                          )}
                        </button>
                      ))}
                </Stack>
              </ScrollArea>
            </div>
          )}
        </>
      )}
    </CascadingMenu>
  )
}
