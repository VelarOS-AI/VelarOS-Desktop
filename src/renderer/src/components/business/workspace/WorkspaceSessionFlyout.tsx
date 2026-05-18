import { type ComponentPropsWithoutRef, type ReactElement, type ReactNode, useState } from 'react'
import { CaretDownIcon, CaretRightIcon, CheckIcon } from '@phosphor-icons/react'

import {
  Button,
  CascadingMenu,
  type CascadingMenuRenderProps,
  ScrollArea,
  Stack,
} from '@velaros/ui-foundation'

import { areBrowserSiteUrlsEquivalent } from '@utils/browser/browserAddress.utils'
import { useI18n } from '@/i18n'

import {
  getBrowserWorkspaceLabel,
  getWorkspaceRootDisplayName,
  getWorkspaceSourceLabel,
  type WorkspaceSessionControlVariant,
  type WorkspaceSessionFlyoutWorkspaceState,
} from './workspaceSessionControl.shared'

import styles from '@/styles/components/business/workspace/WorkspaceSessionControl.module.css'

type WorkspaceDetailKind = 'project' | 'browser'

const FlatWorkspaceMenuMaxItems = 6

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
}: WorkspaceSessionFlyoutProps): ReactElement {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const [selectedDetailKind, setSelectedDetailKind] = useState<Nullable<WorkspaceDetailKind>>(null)
  const {
    activeBrowserSiteContext,
    activeRootEntry,
    activeRootLabel,
    browserSiteUrls,
    error,
    isMutating,
    workspaceRoots,
    debugLabel,
  } = workspace
  const projectRoots = workspaceRoots.filter((root) => root.source === 'user')
  const sessionRoots = workspaceRoots.filter((root) => root.source === 'session')
  const activeSessionRoot = (<T,>(value: T) => (isPresent(value) ? value : null))(sessionRoots.find((root) => root.active) ?? sessionRoots[0])
  const hasProjectRoots = !projectRoots.isEmpty
  const hasBrowserSiteUrls = !browserSiteUrls.isEmpty
  const shouldShowEmptyState = !activeSessionRoot && !hasProjectRoots && !hasBrowserSiteUrls
  const isBrowserModeActive = !!activeBrowserSiteContext
  const workspaceItemCount =
    (activeSessionRoot ? 1 : 0) + projectRoots.length + browserSiteUrls.length
  const shouldUseGroupedLayout = workspaceItemCount > FlatWorkspaceMenuMaxItems
  const activeDetailKind: Nullable<WorkspaceDetailKind> = activeBrowserSiteContext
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
  const shouldShowDetailPanel = !!selectedDetailKind && !selectedDetailItems.isEmpty
  const detailPanelLabel =
    selectedDetailKind === 'browser'
      ? t('workspace.browserSite')
      : selectedDetailKind === 'project'
        ? t('workspace.projectRoot')
        : ''

  const setFlyoutOpen = (nextOpen: boolean): void => {
    setOpen(nextOpen)
    setSelectedDetailKind(nextOpen && shouldUseGroupedLayout ? activeDetailKind : null)
  }
  const shouldShowTriggerLabel =
    !!debugLabel || !!activeBrowserSiteContext || activeRootEntry?.source !== 'session'
  const activeSessionRootSelected =
    !!activeSessionRoot && !isBrowserModeActive && activeSessionRoot.active
  const preferWorkspaceLabel = !!activeBrowserSiteContext || activeRootEntry?.source === 'user'
  const triggerDisplayLabel = preferWorkspaceLabel
    ? activeRootLabel
    : (debugLabel ?? activeRootLabel)
  const triggerDebugTitle =
    preferWorkspaceLabel && debugLabel && triggerDisplayLabel !== debugLabel
      ? debugLabel
      : undefined

  const trigger = (anchorProps?: ComponentPropsWithoutRef<'button'>): ReactElement => (
    <Button
      {...anchorProps}
      variant="ghost"
      size="sm"
      className={`${styles.trigger} ${variant === 'plain' ? styles.triggerPlain : ''}`}
      aria-disabled={readOnly}
      aria-haspopup="menu"
      title={triggerDebugTitle ?? anchorProps?.title}
    >
      {!readOnly && <CaretDownIcon size={14} className={styles.triggerCaret} />}
      {shouldShowTriggerLabel && <span className={styles.triggerLabel}>{triggerDisplayLabel}</span>}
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

  const renderSessionRootItem = (menu: CascadingMenuRenderProps): Nullable<ReactElement> => {
    if (!activeSessionRoot) {
      return null
    }

    return (
      <Button
        variant="ghost"
        size="sm"
        className={`${menu.classes.item} ${styles.menuItemButton}`}
        data-selected={activeSessionRootSelected ? 'true' : undefined}
        role="menuitem"
        aria-current={activeSessionRootSelected ? 'true' : undefined}
        aria-disabled={activeSessionRootSelected}
        disabled={isMutating}
        title={activeSessionRoot.path}
        onPointerEnter={() => menu.openSubmenu(null)}
        onFocus={() => menu.openSubmenu(null)}
        onClick={() => {
          if (activeSessionRootSelected) {
            return
          }

          menu.close()
          onSelectRoot(activeSessionRoot.path)
        }}
      >
        <span className={`${menu.classes.itemLabel} ${styles.menuItemLabel}`}>
          {t('workspace.sessionRoot')}
        </span>
        {activeSessionRootSelected && (
          <CheckIcon size={12} weight="bold" className={menu.classes.check} />
        )}
      </Button>
    )
  }

  const renderFlatWorkspaceItems = (menu: CascadingMenuRenderProps): ReactNode => (
    <>
      {renderSessionRootItem(menu)}

      {projectRoots.map((root) => {
        const selected = !isBrowserModeActive && root.active

        return (
          <Button
            key={root.path}
            variant="ghost"
            size="sm"
            {...menu.getLeafItemProps<HTMLButtonElement>({
              className: `${menu.classes.item} ${styles.menuItemButton}`,
              role: 'menuitem',
            })}
            data-selected={selected ? 'true' : undefined}
            aria-current={selected ? 'true' : undefined}
            aria-disabled={selected}
            disabled={isMutating}
            title={root.path}
            onClick={() => {
              if (selected) {
                return
              }

              menu.close()
              onSelectRoot(root.path)
            }}
          >
            <span className={`${menu.classes.itemLabel} ${styles.menuItemLabel}`}>
              {getWorkspaceRootDisplayName(root)}
            </span>
            <span
              className={`${styles.sourceTag} ${styles.sourceTagProject} ${styles.menuSourceTag}`}
            >
              {t('workspace.projectRoot')}
            </span>
            {selected && <CheckIcon size={12} weight="bold" className={menu.classes.check} />}
          </Button>
        )
      })}

      {browserSiteUrls.map((url) => {
        const active = areBrowserSiteUrlsEquivalent(activeBrowserSiteContext?.url, url)

        return (
          <Button
            key={url}
            variant="ghost"
            size="sm"
            {...menu.getLeafItemProps<HTMLButtonElement>({
              className: `${menu.classes.item} ${styles.menuItemButton}`,
              role: 'menuitem',
            })}
            data-selected={active ? 'true' : undefined}
            aria-current={active ? 'true' : undefined}
            aria-disabled={active}
            disabled={isMutating}
            title={url}
            onClick={() => {
              if (active) {
                return
              }

              menu.close()
              onSelectBrowserSite(url)
            }}
          >
            <span className={`${menu.classes.itemLabel} ${styles.menuItemLabel}`}>
              {getBrowserWorkspaceLabel(url)}
            </span>
            <span
              className={`${styles.sourceTag} ${styles.sourceTagBrowser} ${styles.menuSourceTag}`}
            >
              {t('workspace.browserSite')}
            </span>
            {active && <CheckIcon size={12} weight="bold" className={menu.classes.check} />}
          </Button>
        )
      })}
    </>
  )

  if (readOnly) {
    return <div className={styles.flyout}>{trigger()}</div>
  }

  if (!shouldUseGroupedLayout) {
    return (
      <CascadingMenu
        open={open}
        onOpenChange={setFlyoutOpen}
        activeSubmenuId={null}
        autoCloseOnPointerLeave
        onActiveSubmenuChange={() => setSelectedDetailKind(null)}
        onCloseSubmenus={() => setSelectedDetailKind(null)}
        anchorClassName={styles.flyout}
        className={`${styles.content} ${styles.flatContent}`}
        side="bottom"
        align="start"
        sideOffset={10}
        widthStrategy="content"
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
          <div {...menu.getPrimaryPanelProps({ role: 'menu', className: styles.flatPanel })}>
            {renderFlatWorkspaceItems(menu)}
            {shouldShowEmptyState && (
              <p className={styles.emptyText}>{t('workspace.empty')}</p>
            )}
            {error && <p className={styles.errorText}>{error}</p>}
          </div>
        )}
      </CascadingMenu>
    )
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
            {renderSessionRootItem(menu)}

            {hasProjectRoots && (
              <Button
                variant="ghost"
                size="sm"
                {...menu.getSubmenuTriggerProps<HTMLButtonElement>('project', {
                  className: `${menu.classes.item} ${styles.menuItemButton}`,
                  role: 'menuitem',
                })}
                disabled={isMutating}
              >
                <span className={menu.classes.itemLabel}>{t('workspace.projectRoot')}</span>
                <span className={menu.classes.count}>{projectRoots.length}</span>
                <CaretRightIcon size={12} className={menu.classes.disclosure} />
              </Button>
            )}

            {hasBrowserSiteUrls && (
              <Button
                variant="ghost"
                size="sm"
                {...menu.getSubmenuTriggerProps<HTMLButtonElement>('browser', {
                  className: `${menu.classes.item} ${styles.menuItemButton}`,
                  role: 'menuitem',
                })}
                disabled={isMutating}
              >
                <span className={menu.classes.itemLabel}>{t('workspace.browserSite')}</span>
                <span className={menu.classes.count}>{browserSiteUrls.length}</span>
                <CaretRightIcon size={12} className={menu.classes.disclosure} />
              </Button>
            )}

            {shouldShowEmptyState && (
              <p className={styles.emptyText}>{t('workspace.empty')}</p>
            )}
            {error && <p className={styles.errorText}>{error}</p>}
          </div>

          {shouldShowDetailPanel && (
            <div
              {...menu.getSubmenuPanelProps({
                className: styles.detailPanel,
              })}
            >
              <ScrollArea className={styles.list} role="listbox" aria-label={detailPanelLabel}>
                <Stack gap="xs">
                  {selectedDetailKind === 'browser'
                    ? browserSiteUrls.map((url) => {
                        const active = areBrowserSiteUrlsEquivalent(
                          activeBrowserSiteContext?.url,
                          url
                        )

                        return (
                          <Button
                            key={url}
                            variant="ghost"
                            size="sm"
                            className={`${menu.classes.item} ${styles.menuItemButton}`}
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
                            <span className={`${menu.classes.itemLabel} ${styles.menuItemLabel}`}>
                              {getBrowserWorkspaceLabel(url)}
                            </span>
                            {active && (
                              <CheckIcon size={12} weight="bold" className={menu.classes.check} />
                            )}
                          </Button>
                        )
                      })
                    : projectRoots.map((root) => {
                        const selected = !isBrowserModeActive && root.active

                        return (
                          <Button
                            key={root.path}
                            variant="ghost"
                            size="sm"
                            className={`${menu.classes.item} ${styles.menuItemButton}`}
                            data-selected={selected ? 'true' : undefined}
                            title={root.path}
                            role="option"
                            aria-selected={selected}
                            aria-disabled={selected}
                            disabled={isMutating}
                            onClick={() => {
                              if (selected) {
                                return
                              }

                              menu.close()
                              onSelectRoot(root.path)
                            }}
                          >
                            <span className={`${menu.classes.itemLabel} ${styles.menuItemLabel}`}>
                              {getWorkspaceRootDisplayName(root)}
                            </span>
                            {selected && (
                              <CheckIcon size={12} weight="bold" className={menu.classes.check} />
                            )}
                          </Button>
                        )
                      })}
                </Stack>
              </ScrollArea>
            </div>
          )}
        </>
      )}
    </CascadingMenu>
  )
}
