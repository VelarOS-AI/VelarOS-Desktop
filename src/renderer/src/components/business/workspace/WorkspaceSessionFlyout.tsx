import { type ComponentPropsWithoutRef, type ReactElement, type ReactNode, useState } from 'react'
import { CaretDownIcon, CaretRightIcon, CheckIcon } from '@phosphor-icons/react'

import { isProjectWorkspaceRootSource } from '@velaros/core/constants/workspaceSpaces'
import { Button } from '@velaros/ui/primitives/buttons/Button'
import { HoverRevealRow } from '@velaros/ui/primitives/layout/HoverRevealRow'
import { ScrollArea } from '@velaros/ui/primitives/layout/ScrollArea'
import { Stack } from '@velaros/ui/primitives/layout/Stack'

import { areBrowserSiteUrlsEquivalent } from '@utils/browser/browserAddress.utils'
import { StyleUtils } from '@utils/style/style.utils'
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
  resolveWorkspaceSourceTagLabel,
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
  onSelectSystemWorkspace: () => void
  onSelectBrowserStartPage: () => void
  onSelectRoot: (path: string) => void
  onSelectBrowserSite: (url: string) => void
}

export function WorkspaceSessionFlyout({
  readOnly = false,
  variant = 'default',
  workspace,
  onSelectSystemWorkspace,
  onSelectBrowserStartPage,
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
    isBrowserStartPageActive = false,
    isSystemWorkspaceActive,
    workspaceRoots,
  } = workspace
  const projectRoots = workspaceRoots.filter((root) => isProjectWorkspaceRootSource(root.source))
  const hasProjectRoots = !projectRoots.isEmpty
  const hasBrowserSiteUrls = !browserSiteUrls.isEmpty
  const hasBrowserWorkspaceEntry = true
  const shouldShowEmptyState = false
  const isBrowserModeActive = !!activeBrowserSiteContext || isBrowserStartPageActive
  const workspaceItemCount = 1 + projectRoots.length + Math.max(1, browserSiteUrls.length)
  const shouldUseGroupedLayout = workspaceItemCount > FlatWorkspaceMenuMaxItems
  const activeDetailKind: Nullable<WorkspaceDetailKind> = activeBrowserSiteContext
    ? 'browser'
    : isBrowserStartPageActive
      ? 'browser'
      : activeRootEntry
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
    !!activeBrowserSiteContext || isBrowserStartPageActive || !!activeRootEntry || isSystemWorkspaceActive
  const triggerDisplayLabel = activeRootLabel

  function renderSourceTag({
    className,
    label,
    sourceClassName,
    sourceLabel,
  }: {
    className?: string
    label: string
    sourceClassName: string
    sourceLabel: string
  }): Nullable<ReactElement> {
    const visibleSourceLabel = resolveWorkspaceSourceTagLabel(label, sourceLabel)
    if (!visibleSourceLabel) return null

    return (
      <span className={`${styles.sourceTag} ${sourceClassName}${className ? ` ${className}` : ''}`}>
        {visibleSourceLabel}
      </span>
    )
  }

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
      {(!!activeBrowserSiteContext || isBrowserStartPageActive) &&
        renderSourceTag({
          label: triggerDisplayLabel,
          sourceClassName: styles.sourceTagBrowser,
          sourceLabel: t('workspace.browserSite'),
        })}
      {isSystemWorkspaceActive &&
        renderSourceTag({
          label: triggerDisplayLabel,
          sourceClassName: styles.sourceTagSession,
          sourceLabel: t('workspace.systemRoot'),
        })}
      {!activeBrowserSiteContext && !!activeRootEntry &&
        renderSourceTag({
          label: triggerDisplayLabel,
          sourceClassName: styles.sourceTagProject,
          sourceLabel: getWorkspaceSourceLabel(activeRootEntry, t),
        })}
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
        {sourceLabel && sourceClassName
          ? renderSourceTag({
              className: styles.workspaceHoverPreviewTag,
              label,
              sourceClassName,
              sourceLabel,
            })
          : null}
        {selected ? (
          <CheckIcon size={12} weight="bold" className={styles.workspaceHoverPreviewCheck} />
        ) : null}
      </>
    )
  }

  const renderFlatWorkspaceItems = (menu: BusinessCascadingMenuRenderProps): ReactNode => (
    <>
      <HoverRevealRow<HTMLButtonElement>
        disabled={isSystemWorkspaceActive}
        revealClassName={styles.workspaceHoverPreview}
        reveal={renderWorkspaceRevealContent({
          label: t('workspace.systemRoot'),
          selected: isSystemWorkspaceActive,
          sourceClassName: styles.sourceTagSession,
          sourceLabel: t('workspace.systemRoot'),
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
            data-selected={optionalWhenLazy(isSystemWorkspaceActive, () => 'true')}
            aria-current={optionalWhenLazy(isSystemWorkspaceActive, () => 'true')}
            aria-disabled={isSystemWorkspaceActive}
            disabled={isSystemWorkspaceActive}
            title={t('workspace.systemRoot')}
            onClick={() => {
              if (isSystemWorkspaceActive) return

              menu.close()
              onSelectSystemWorkspace()
            }}
          >
            <span className={`${menu.classes.itemLabel} ${styles.menuItemLabel}`}>
              {t('workspace.systemRoot')}
            </span>
            {renderSourceTag({
              className: styles.menuSourceTag,
              label: t('workspace.systemRoot'),
              sourceClassName: styles.sourceTagSession,
              sourceLabel: t('workspace.systemRoot'),
            })}
            {isSystemWorkspaceActive && (
              <BusinessCascadingMenuSelectedIndicator menu={menu} size={12} />
            )}
          </Button>
        )}
      </HoverRevealRow>

      {projectRoots.map((root) => {
        const selected = !isBrowserModeActive && root.active
        const label = getWorkspaceRootDisplayName(root)
        const sourceLabel = t('workspace.projectRoot')

        return (
          <HoverRevealRow<HTMLButtonElement>
            key={root.path}
            disabled={selected}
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
                disabled={selected}
                title={root.path}
                onClick={() => {
                  if (selected) return

                  menu.close()
                  onSelectRoot(root.path)
                }}
              >
                <span className={`${menu.classes.itemLabel} ${styles.menuItemLabel}`}>
                  {label}
                </span>
                {renderSourceTag({
                  className: styles.menuSourceTag,
                  label,
                  sourceClassName: styles.sourceTagProject,
                  sourceLabel,
                })}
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
            disabled={active}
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
                disabled={active}
                title={url}
                onClick={() => {
                  if (active) return

                  menu.close()
                  onSelectBrowserSite(url)
                }}
              >
                <span className={`${menu.classes.itemLabel} ${styles.menuItemLabel}`}>
                  {label}
                </span>
                {renderSourceTag({
                  className: styles.menuSourceTag,
                  label,
                  sourceClassName: styles.sourceTagBrowser,
                  sourceLabel,
                })}
                {active && <BusinessCascadingMenuSelectedIndicator menu={menu} size={12} />}
              </Button>
            )}
          </HoverRevealRow>
        )
      })}

      {!hasBrowserSiteUrls && (
        <HoverRevealRow<HTMLButtonElement>
          disabled={isBrowserStartPageActive}
          revealClassName={styles.workspaceHoverPreview}
          reveal={renderWorkspaceRevealContent({
            label: t('workspace.browserSite'),
            selected: isBrowserStartPageActive,
            sourceClassName: styles.sourceTagBrowser,
            sourceLabel: t('workspace.browserSite'),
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
              data-selected={optionalWhenLazy(isBrowserStartPageActive, () => 'true')}
              aria-current={optionalWhenLazy(isBrowserStartPageActive, () => 'true')}
              aria-disabled={isBrowserStartPageActive}
              disabled={isBrowserStartPageActive}
              title={t('workspace.browserSite')}
              onClick={() => {
                if (isBrowserStartPageActive) return

                menu.close()
                onSelectBrowserStartPage()
              }}
            >
              <span className={`${menu.classes.itemLabel} ${styles.menuItemLabel}`}>
                {t('workspace.browserSite')}
              </span>
              {renderSourceTag({
                className: styles.menuSourceTag,
                label: t('workspace.browserSite'),
                sourceClassName: styles.sourceTagBrowser,
                sourceLabel: t('workspace.browserSite'),
              })}
              {isBrowserStartPageActive && (
                <BusinessCascadingMenuSelectedIndicator menu={menu} size={12} />
              )}
            </Button>
          )}
        </HoverRevealRow>
      )}
    </>
  )

  if (readOnly) return <TopBarControlMain className={cx('flyout')}>{trigger()}</TopBarControlMain>

  if (!shouldUseGroupedLayout) return (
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
              disabled: false,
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
            disabled: false,
          })
        )
      }
    >
      {(menu) => (
        <>
          <div {...menu.getPrimaryPanelProps({ role: 'menu' })}>
            <Button
              variant="ghost"
              size="sm"
              {...menu.getLeafItemProps<HTMLButtonElement>({
                className: `${menu.classes.item} ${styles.menuItemButton}`,
                role: 'menuitem',
              })}
              data-selected={optionalWhenLazy(isSystemWorkspaceActive, () => 'true')}
              aria-current={optionalWhenLazy(isSystemWorkspaceActive, () => 'true')}
              aria-disabled={isSystemWorkspaceActive}
              disabled={isSystemWorkspaceActive}
              onClick={() => {
                if (isSystemWorkspaceActive) return

                menu.close()
                onSelectSystemWorkspace()
              }}
            >
              <span className={menu.classes.itemLabel}>{t('workspace.systemRoot')}</span>
              {isSystemWorkspaceActive && (
                <BusinessCascadingMenuSelectedIndicator menu={menu} size={12} />
              )}
            </Button>

            {hasProjectRoots && (
              <Button
                variant="ghost"
                size="sm"
                {...menu.getSubmenuTriggerProps<HTMLButtonElement>('project', {
                  className: `${menu.classes.item} ${styles.menuItemButton}`,
                  role: 'menuitem',
                })}
                disabled={false}
              >
                <span className={menu.classes.itemLabel}>{t('workspace.projectRoot')}</span>
                <span className={menu.classes.count}>{projectRoots.length}</span>
                <CaretRightIcon size={12} className={menu.classes.disclosure} />
              </Button>
            )}

            {hasBrowserWorkspaceEntry ? (
              hasBrowserSiteUrls ? (
                <Button
                  variant="ghost"
                  size="sm"
                  {...menu.getSubmenuTriggerProps<HTMLButtonElement>('browser', {
                    className: `${menu.classes.item} ${styles.menuItemButton}`,
                    role: 'menuitem',
                  })}
                  disabled={false}
                >
                  <span className={menu.classes.itemLabel}>{t('workspace.browserSite')}</span>
                  <span className={menu.classes.count}>{browserSiteUrls.length}</span>
                  <CaretRightIcon size={12} className={menu.classes.disclosure} />
                </Button>
              ) : (
                <Button
                  variant="ghost"
                  size="sm"
                  {...menu.getLeafItemProps<HTMLButtonElement>({
                    className: `${menu.classes.item} ${styles.menuItemButton}`,
                    role: 'menuitem',
                  })}
                  data-selected={optionalWhenLazy(isBrowserStartPageActive, () => 'true')}
                  aria-current={optionalWhenLazy(isBrowserStartPageActive, () => 'true')}
                  aria-disabled={isBrowserStartPageActive}
                  disabled={isBrowserStartPageActive}
                  onClick={() => {
                    if (isBrowserStartPageActive) return

                    menu.close()
                    onSelectBrowserStartPage()
                  }}
                >
                  <span className={menu.classes.itemLabel}>{t('workspace.browserSite')}</span>
                  {isBrowserStartPageActive && (
                    <BusinessCascadingMenuSelectedIndicator menu={menu} size={12} />
                  )}
                </Button>
              )
            ) : null}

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
                            disabled={active}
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
                                disabled={active}
                                onClick={() => {
                                  if (active) return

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
                            disabled={selected}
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
                                disabled={selected}
                                onClick={() => {
                                  if (selected) return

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
