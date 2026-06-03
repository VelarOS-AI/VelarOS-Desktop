import { type ComponentPropsWithoutRef, type ReactElement, type ReactNode, useState } from 'react'
import { CaretDownIcon, CaretRightIcon, CheckIcon } from '@phosphor-icons/react'
import { StyleUtils } from '@utils/style/style.utils'

import { Button } from '@velaros/ui-foundation/buttons/Button'
import { HoverRevealRow } from '@velaros/ui-foundation/layout/HoverRevealRow'
import { ScrollArea } from '@velaros/ui-foundation/layout/ScrollArea'
import { Stack } from '@velaros/ui-foundation/layout/Stack'

import { areBrowserSiteUrlsEquivalent } from '@utils/browser/browserAddress.utils'
import { useI18n } from '@/i18n'

import {
  BusinessCascadingMenu,
  type BusinessCascadingMenuRenderProps,
  BusinessCascadingMenuSelectedIndicator,
} from '../menu'
import {
  getTopBarControlMainButtonClassName,
  getTopBarControlMainClassName,
  getTopBarControlPanelClassName,
  TopBarControlMain,
} from '../topbar'

import {
  getBrowserWorkspaceLabel,
  getWorkspaceRootDisplayName,
  getWorkspaceSourceLabel,
  type WorkspaceSessionControlVariant,
  type WorkspaceSessionFlyoutWorkspaceState,
} from './workspaceSessionControl.shared'

import styles from '@/styles/components/business/workspace/WorkspaceSessionControl.module.css'

const cx = StyleUtils.bindCx(styles)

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
  } = workspace
  const projectRoots = workspaceRoots.filter((root) => root.source === 'user')
  const sessionRoots = workspaceRoots.filter((root) => root.source === 'session')
  const activeSessionRoot = toNullable(sessionRoots.find((root) => root.active) ?? sessionRoots[0])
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
    !!activeBrowserSiteContext || activeRootEntry?.source !== 'session'
  const activeSessionRootSelected =
    !!activeSessionRoot && !isBrowserModeActive && activeSessionRoot.active
  const triggerDisplayLabel = activeRootLabel

  const trigger = (anchorProps?: ComponentPropsWithoutRef<'button'>): ReactElement => (
    <Button
      {...anchorProps}
      variant="ghost"
      size="sm"
      className={getTopBarControlMainButtonClassName(
        cx('trigger', variant === 'plain' && 'triggerPlain')
      )}
      aria-disabled={readOnly}
      aria-haspopup="menu"
      title={anchorProps?.title}
    >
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
      {!readOnly && <CaretDownIcon size={14} className={styles.triggerCaret} />}
    </Button>
  )

  function renderWorkspaceRevealContent({
    label,
    selected = false,
    sourceClassName,
    sourceLabel,
  }: {
    label: string
    selected?: boolean
    sourceClassName?: string
    sourceLabel?: string
  }): ReactElement {
    return (
      <>
        <span className={styles.workspaceHoverPreviewLabel}>{label}</span>
        {sourceLabel && sourceClassName ? (
          <span
            className={`${styles.sourceTag} ${sourceClassName} ${styles.workspaceHoverPreviewTag}`}
          >
            {sourceLabel}
          </span>
        ) : null}
        {selected ? (
          <CheckIcon size={12} weight="bold" className={styles.workspaceHoverPreviewCheck} />
        ) : null}
      </>
    )
  }

  const renderSessionRootItem = (
    menu: BusinessCascadingMenuRenderProps
  ): Nullable<ReactElement> => {
    if (!activeSessionRoot) {
      return null
    }

    const label = t('workspace.sessionRoot')

    return (
      <HoverRevealRow<HTMLButtonElement>
        disabled={isMutating}
        revealClassName={styles.workspaceHoverPreview}
        reveal={renderWorkspaceRevealContent({
          label,
          selected: activeSessionRootSelected,
        })}
      >
        {(hoverRevealProps) => (
          <Button
            {...hoverRevealProps}
            variant="ghost"
            size="sm"
            className={`${menu.classes.item} ${styles.menuItemButton}`}
            data-selected={optionalWhenLazy(activeSessionRootSelected, () => 'true')}
            role="menuitem"
            aria-current={optionalWhenLazy(activeSessionRootSelected, () => 'true')}
            aria-disabled={activeSessionRootSelected}
            disabled={isMutating}
            title={activeSessionRoot.path}
            onPointerEnter={() => menu.openSubmenu(null)}
            onFocus={(event) => {
              hoverRevealProps.onFocus(event)
              menu.openSubmenu(null)
            }}
            onClick={() => {
              if (activeSessionRootSelected) {
                return
              }

              menu.close()
              onSelectRoot(activeSessionRoot.path)
            }}
          >
            <span className={`${menu.classes.itemLabel} ${styles.menuItemLabel}`}>
              {label}
            </span>
            {activeSessionRootSelected && (
              <BusinessCascadingMenuSelectedIndicator menu={menu} size={12} />
            )}
          </Button>
        )}
      </HoverRevealRow>
    )
  }

  const renderFlatWorkspaceItems = (menu: BusinessCascadingMenuRenderProps): ReactNode => (
    <>
      {renderSessionRootItem(menu)}

      {projectRoots.map((root) => {
        const selected = !isBrowserModeActive && root.active
        const label = getWorkspaceRootDisplayName(root)
        const sourceLabel = t('workspace.projectRoot')

        return (
          <HoverRevealRow<HTMLButtonElement>
            key={root.path}
            disabled={isMutating}
            revealClassName={styles.workspaceHoverPreview}
            reveal={renderWorkspaceRevealContent({
              label,
              selected,
              sourceClassName: styles.sourceTagProject,
              sourceLabel,
            })}
          >
            {(hoverRevealProps) => (
              <Button
                {...menu.getLeafItemProps<HTMLButtonElement>({
                  className: `${menu.classes.item} ${styles.menuItemButton}`,
                  role: 'menuitem',
                })}
                {...hoverRevealProps}
                variant="ghost"
                size="sm"
                data-selected={optionalWhenLazy(selected, () => 'true')}
                aria-current={optionalWhenLazy(selected, () => 'true')}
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
                  {label}
                </span>
                <span
                  className={`${styles.sourceTag} ${styles.sourceTagProject} ${styles.menuSourceTag}`}
                >
                  {sourceLabel}
                </span>
                {selected && <BusinessCascadingMenuSelectedIndicator menu={menu} size={12} />}
              </Button>
            )}
          </HoverRevealRow>
        )
      })}

      {browserSiteUrls.map((url) => {
        const active = areBrowserSiteUrlsEquivalent(activeBrowserSiteContext?.url, url)
        const label = getBrowserWorkspaceLabel(url)
        const sourceLabel = t('workspace.browserSite')

        return (
          <HoverRevealRow<HTMLButtonElement>
            key={url}
            disabled={isMutating}
            revealClassName={styles.workspaceHoverPreview}
            reveal={renderWorkspaceRevealContent({
              label,
              selected: active,
              sourceClassName: styles.sourceTagBrowser,
              sourceLabel,
            })}
          >
            {(hoverRevealProps) => (
              <Button
                {...menu.getLeafItemProps<HTMLButtonElement>({
                  className: `${menu.classes.item} ${styles.menuItemButton}`,
                  role: 'menuitem',
                })}
                {...hoverRevealProps}
                variant="ghost"
                size="sm"
                data-selected={optionalWhenLazy(active, () => 'true')}
                aria-current={optionalWhenLazy(active, () => 'true')}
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
                  {label}
                </span>
                <span
                  className={`${styles.sourceTag} ${styles.sourceTagBrowser} ${styles.menuSourceTag}`}
                >
                  {sourceLabel}
                </span>
                {active && <BusinessCascadingMenuSelectedIndicator menu={menu} size={12} />}
              </Button>
            )}
          </HoverRevealRow>
        )
      })}
    </>
  )

  if (readOnly) {
    return <TopBarControlMain className={cx('flyout')}>{trigger()}</TopBarControlMain>
  }

  if (!shouldUseGroupedLayout) {
    return (
      <BusinessCascadingMenu
        open={open}
        onOpenChange={setFlyoutOpen}
        activeSubmenuId={null}
        onActiveSubmenuChange={() => setSelectedDetailKind(null)}
        onCloseSubmenus={() => setSelectedDetailKind(null)}
        anchorClassName={getTopBarControlMainClassName(cx('flyout'))}
        className={getTopBarControlPanelClassName(cx('content', 'flatContent'))}
        side="bottom"
        align="start"
        sideOffset={10}
        widthStrategy="content"
        anchor={({ getAnchorProps }) =>
          trigger(
            getAnchorProps<HTMLButtonElement>({
              disabled: isMutating,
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
      </BusinessCascadingMenu>
    )
  }

  return (
    <BusinessCascadingMenu
      open={open}
      onOpenChange={setFlyoutOpen}
      activeSubmenuId={selectedDetailKind}
      onActiveSubmenuChange={(submenuId) => {
        setSelectedDetailKind(submenuId === 'project' || submenuId === 'browser' ? submenuId : null)
      }}
      onCloseSubmenus={() => setSelectedDetailKind(null)}
      anchorClassName={getTopBarControlMainClassName(cx('flyout'))}
      className={getTopBarControlPanelClassName(cx('content'))}
      side="bottom"
      align="start"
      sideOffset={10}
      submenuAlign="top"
      widthStrategy="adaptive"
      anchor={({ getAnchorProps }) =>
        trigger(
          getAnchorProps<HTMLButtonElement>({
            disabled: isMutating,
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
                        const label = getBrowserWorkspaceLabel(url)

                        return (
                          <HoverRevealRow<HTMLButtonElement>
                            key={url}
                            disabled={isMutating}
                            revealClassName={styles.workspaceHoverPreview}
                            reveal={renderWorkspaceRevealContent({ label, selected: active })}
                          >
                            {(hoverRevealProps) => (
                              <Button
                                {...hoverRevealProps}
                                variant="ghost"
                                size="sm"
                                className={`${menu.classes.item} ${styles.menuItemButton}`}
                                data-selected={optionalWhenLazy(active, () => 'true')}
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
                                <span
                                  className={`${menu.classes.itemLabel} ${styles.menuItemLabel}`}
                                >
                                  {label}
                                </span>
                                {active && (
                                  <BusinessCascadingMenuSelectedIndicator menu={menu} size={12} />
                                )}
                              </Button>
                            )}
                          </HoverRevealRow>
                        )
                      })
                    : projectRoots.map((root) => {
                        const selected = !isBrowserModeActive && root.active
                        const label = getWorkspaceRootDisplayName(root)

                        return (
                          <HoverRevealRow<HTMLButtonElement>
                            key={root.path}
                            disabled={isMutating}
                            revealClassName={styles.workspaceHoverPreview}
                            reveal={renderWorkspaceRevealContent({ label, selected })}
                          >
                            {(hoverRevealProps) => (
                              <Button
                                {...hoverRevealProps}
                                variant="ghost"
                                size="sm"
                                className={`${menu.classes.item} ${styles.menuItemButton}`}
                                data-selected={optionalWhenLazy(selected, () => 'true')}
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
                                <span
                                  className={`${menu.classes.itemLabel} ${styles.menuItemLabel}`}
                                >
                                  {label}
                                </span>
                                {selected && (
                                  <BusinessCascadingMenuSelectedIndicator menu={menu} size={12} />
                                )}
                              </Button>
                            )}
                          </HoverRevealRow>
                        )
                      })}
                </Stack>
              </ScrollArea>
            </div>
          )}
        </>
      )}
    </BusinessCascadingMenu>
  )
}
