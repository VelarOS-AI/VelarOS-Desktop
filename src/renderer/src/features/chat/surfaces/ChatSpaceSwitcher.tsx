import { type ReactElement, useEffect, useState } from 'react'
import { CaretDownIcon, CheckIcon, PlusIcon } from '@phosphor-icons/react'

import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import { Button } from '@velaros/ui/primitives/buttons/Button'
import {
  getTopBarControlMainButtonClassName,
  getTopBarControlPanelClassName,
  TopBarControlFrame,
  TopBarControlMain,
} from '@velaros/ui/product/layout/TopBarControlFrame'
import {
  BusinessCascadingMenu,
  type BusinessCascadingMenuRenderProps,
} from '@velaros/ui/product/menus/BusinessCascadingMenu'

import { getWorkspaceSpaceDescriptor } from '@components/business/workspace/workspaceSpaceDescriptors'
import { WorkspaceSpaceIcon } from '@components/business/workspace/WorkspaceSpaceIcon'
import { useWorkspaceSessionControlViewModel } from '@hooks/workspace/useWorkspaceSessionControlViewModel'
import { OnboardingCloseWorkspaceDockMenusEventName } from '@utils/onboarding/onboardingInteractionEvents'
import { StyleUtils } from '@utils/style/style.utils'

import {
  type ChatSpaceSwitcherItem,
  type ChatSpaceSwitcherMenuAction,
  type ChatSpaceSwitcherSessionContext,
  resolveChatSpaceSwitcherItems,
  resolveChatSpaceSwitcherMenuActions,
} from './chatSpaceSwitcherModel'

import styles from '@/styles/features/chat/ChatSpaceSwitcher.module.css'

const cx = StyleUtils.bindCx(styles)

interface ChatSpaceSwitcherProps {
  currentSession: ChatSpaceSwitcherSessionContext
  refreshKey?: number
  readOnly?: boolean
  variant?: 'topbar' | 'dock'
  browserStartPageActive?: boolean
  onSelectProjectWorkspaceContext?: (projectRef: string) => boolean
  onSelectBrowserWorkspaceContext?: (
    url?: LooseOptional<string>,
    contextId?: LooseOptional<string>
  ) => boolean
  onSelectSystemWorkspaceContext?: () => boolean
  /** 选中当前 folder 内任意工作区成员（按成员 id），用于多系统/多浏览器间切换。 */
  onSelectWorkspaceContext?: (contextId: string) => void
  /** 在当前 folder 新增一个该类型工作区（系统/浏览器直接建，项目走选目录）。 */
  onAddWorkspace?: (space: WorkspaceSpaceKind) => void
  onCloseBrowserStartPage?: () => void
  onOpenBrowserStartPage?: () => void
}

function normalizeMenuActionText(value: string): string {
  return value.trim().replace(/\s+/gu, ' ')
}

function resolveChatSpaceSwitcherMenuActionPresentation(action: ChatSpaceSwitcherMenuAction): {
  label: string
  detail: Nullable<string>
} {
  const label = normalizeMenuActionText(action.label)
  const detail = normalizeMenuActionText(action.detail)

  return {
    label: action.label,
    detail: label !== detail ? action.detail : null,
  }
}

export function ChatSpaceSwitcher({
  currentSession,
  refreshKey,
  browserStartPageActive = false,
  onSelectProjectWorkspaceContext,
  onSelectBrowserWorkspaceContext,
  onSelectSystemWorkspaceContext,
  onSelectWorkspaceContext,
  onAddWorkspace,
  onCloseBrowserStartPage,
  onOpenBrowserStartPage,
  readOnly = false,
  variant = 'topbar',
}: ChatSpaceSwitcherProps): ReactElement {
  const [menuOpen, setMenuOpen] = useState(false)
  const [systemMenuOpen, setSystemMenuOpen] = useState(false)
  const [projectMenuOpen, setProjectMenuOpen] = useState(false)
  const [browserMenuOpen, setBrowserMenuOpen] = useState(false)

  useEffect(() => {
    const closeWorkspaceMenus = (): void => {
      setMenuOpen(false)
      setSystemMenuOpen(false)
      setProjectMenuOpen(false)
      setBrowserMenuOpen(false)
    }
    window.addEventListener(OnboardingCloseWorkspaceDockMenusEventName, closeWorkspaceMenus)
    return () =>
      window.removeEventListener(OnboardingCloseWorkspaceDockMenusEventName, closeWorkspaceMenus)
  }, [])
  const {
    t,
    flyoutWorkspace,
    selectWorkspaceRootAndLeaveBrowserSite,
    enterBrowserSite,
    setSystemWorkspaceActive,
  } = useWorkspaceSessionControlViewModel({
    sessionId: currentSession.id,
    refreshKey,
    readOnly,
    activeWorkspaceSpace: currentSession.space,
  })
  const items = resolveChatSpaceSwitcherItems({
    currentSession,
    workspace: {
      ...flyoutWorkspace,
      isBrowserStartPageActive: browserStartPageActive,
    },
    t,
  })
  const menuActions = resolveChatSpaceSwitcherMenuActions({
    currentSession,
    workspace: {
      ...flyoutWorkspace,
      isBrowserStartPageActive: browserStartPageActive,
    },
    t,
  })
  const systemItem = items.find((item) => item.space === WorkspaceSpaceKind.System)
  const projectItem = items.find((item) => item.space === WorkspaceSpaceKind.Project)
  const browserItem = items.find((item) => item.space === WorkspaceSpaceKind.Browser)
  const systemMenuActions = menuActions.filter(
    (action) => action.kind === 'system' || action.kind === 'add-system'
  )
  const projectMenuActions = menuActions.filter(
    (action) => action.kind === 'project-root' || action.kind === 'add-project'
  )
  const browserMenuActions = menuActions.filter(
    (action) => action.kind === 'browser-site' || action.kind === 'add-browser'
  )

  const selectProjectChatContext = (targetPath: string): boolean =>
    onSelectProjectWorkspaceContext?.(targetPath) ?? true

  const selectBrowserChatContext = (
    url?: LooseOptional<string>,
    contextId?: LooseOptional<string>
  ): boolean => onSelectBrowserWorkspaceContext?.(url, contextId) ?? true

  const openProjectTarget = (targetPath: string): void => {
    if (!selectProjectChatContext(targetPath)) return

    void selectWorkspaceRootAndLeaveBrowserSite(targetPath).catch(() => undefined)
  }

  const switchSpace = (item: ChatSpaceSwitcherItem): void => {
    if (readOnly || item.disabled) return

    switch (item.space) {
      case WorkspaceSpaceKind.System:
        onCloseBrowserStartPage?.()
        onSelectSystemWorkspaceContext?.()
        void setSystemWorkspaceActive()
        return
      case WorkspaceSpaceKind.Project:
        if (!item.targetPath) return
        onCloseBrowserStartPage?.()
        openProjectTarget(item.targetPath)
        return
      case WorkspaceSpaceKind.Browser:
        if (!selectBrowserChatContext(item.targetUrl, item.targetContextId)) return
        if (!item.targetUrl) {
          onOpenBrowserStartPage?.()
          return
        }
        void enterBrowserSite(item.targetUrl)
    }
  }
  const executeMenuAction = (action: ChatSpaceSwitcherMenuAction): void => {
    if (readOnly || action.disabled) return

    switch (action.kind) {
      case 'system':
        onCloseBrowserStartPage?.()
        // 多系统工作区：带 targetContextId 时按成员 id 切换；否则回落选/建系统工作区。
        if (action.targetContextId) onSelectWorkspaceContext?.(action.targetContextId)
        else onSelectSystemWorkspaceContext?.()
        void setSystemWorkspaceActive()
        return
      case 'project-root':
        if (!action.targetPath) return
        onCloseBrowserStartPage?.()
        openProjectTarget(action.targetPath)
        return
      case 'browser-start':
        if (!selectBrowserChatContext()) return
        onOpenBrowserStartPage?.()
        return
      case 'browser-site':
        if (!action.targetUrl && !action.targetContextId) return
        if (!selectBrowserChatContext(action.targetUrl, action.targetContextId)) return
        // 还停在起始页的浏览器成员没有 URL：切到该成员后打开起始页，与顶部分段的行为一致。
        if (!action.targetUrl) {
          onOpenBrowserStartPage?.()
          return
        }
        // 选择既有浏览器成员时，选择动作会用该 member session id 恢复它的运行时。
        // 这里若立刻用旧 render 的 sessionId 再 enter，会把目标 URL 写进上一个工作区。
        if (!action.targetContextId) void enterBrowserSite(action.targetUrl)
        return
      case 'add-system':
        onCloseBrowserStartPage?.()
        onAddWorkspace?.(WorkspaceSpaceKind.System)
        return
      case 'add-browser':
        onAddWorkspace?.(WorkspaceSpaceKind.Browser)
        return
      case 'add-project':
        // 与 add-system/add-browser 一致：走 addWorkspaceToFolder，在「新建的项目成员」上挂载根并切换右侧页面。
        // （旧流程把根挂在切换前的活跃成员上，导致右侧页面不切换。）
        onCloseBrowserStartPage?.()
        onAddWorkspace?.(WorkspaceSpaceKind.Project)
    }
  }
  const renderSegmentButton = (item: ChatSpaceSwitcherItem): ReactElement => {
    const disabled =
      readOnly ||
      (item.disabled && !item.active) ||
      (item.space === WorkspaceSpaceKind.Browser && !item.targetUrl && !onOpenBrowserStartPage)

    return (
      <Button
        key={item.space}
        variant="ghost"
        size="sm"
        className={getTopBarControlMainButtonClassName(
          cx('segment', item.active && 'segmentActive')
        )}
        aria-pressed={item.active}
        disabled={disabled}
        title={`${item.detail}: ${item.label}`}
        onClick={() => switchSpace(item)}
      >
        <span className={styles.segmentGlyph} aria-hidden="true">
          <WorkspaceSpaceIcon space={item.space} size={13} weight="bold" />
        </span>
        <span className={styles.segmentLabel}>{item.label}</span>
      </Button>
    )
  }
  const renderMenuItems = (
    menu: BusinessCascadingMenuRenderProps,
    actions: readonly ChatSpaceSwitcherMenuAction[]
  ): ReactElement => (
    <div
      {...menu.getPrimaryPanelProps({ role: 'menu', className: styles.menuList })}
      data-tour-workspace-dock-menu
    >
      {actions.map((action) => {
        const disabled =
          action.disabled || (action.kind === 'browser-start' && !onOpenBrowserStartPage)
        const presentation = resolveChatSpaceSwitcherMenuActionPresentation(action)
        // 仅「添加工作区 / 浏览器起始页」这类动作保留 + 图标；工作区条目去掉左图标与右侧分类标志。
        const isAddAction =
          action.kind === 'add-system' ||
          action.kind === 'add-project' ||
          action.kind === 'add-browser' ||
          action.kind === 'browser-start'

        return (
          <Button
            key={`${action.kind}:${action.targetContextId ?? action.targetPath ?? action.targetUrl ?? action.space}`}
            variant="ghost"
            size="sm"
            {...menu.getLeafItemProps<HTMLButtonElement>({
              className: `${menu.classes.item} ${styles.menuItem}`,
              role: 'menuitem',
            })}
            data-selected={action.active}
            disabled={disabled}
            title={action.targetPath ?? action.targetUrl ?? action.detail}
            onClick={() => {
              if (disabled) return

              menu.close()
              executeMenuAction(action)
            }}
          >
            {isAddAction && (
              <span className={styles.menuGlyph} aria-hidden="true">
                <PlusIcon size={12} weight="bold" />
              </span>
            )}
            <span className={menu.classes.itemLabel}>{presentation.label}</span>
            {action.active && (
              <CheckIcon className={styles.menuCheck} size={12} weight="bold" />
            )}
          </Button>
        )
      })}
    </div>
  )
  const renderSegmentMenu = ({
    actions,
    dataMenuKind,
    item,
    open,
    setOpen,
    title,
  }: {
    actions: readonly ChatSpaceSwitcherMenuAction[]
    dataMenuKind: 'system' | 'project' | 'browser'
    item: ChatSpaceSwitcherItem
    open: boolean
    setOpen: (open: boolean) => void
    title: string
  }): ReactElement => (
    <BusinessCascadingMenu
      open={open}
      onOpenChange={setOpen}
      activeSubmenuId={null}
      onActiveSubmenuChange={() => undefined}
      onCloseSubmenus={() => undefined}
      anchorClassName={styles.segmentMenuAnchor}
      className={getTopBarControlPanelClassName(styles.menuPanel)}
      side="bottom"
      align="center"
      sideOffset={6}
      widthStrategy="anchor"
      anchor={({ getAnchorProps }) => (
        <Button
          {...getAnchorProps<HTMLButtonElement>({
            disabled: readOnly,
          })}
          key={item.space}
          variant="ghost"
          size="sm"
          className={getTopBarControlMainButtonClassName(
            cx('segment', item.active && 'segmentActive')
          )}
          data-menu-kind={dataMenuKind}
          aria-pressed={item.active}
          title={`${item.detail}: ${item.label}`}
          aria-label={title}
        >
          <span className={styles.segmentGlyph} aria-hidden="true">
            <WorkspaceSpaceIcon space={item.space} size={13} weight="bold" />
          </span>
          <span className={styles.segmentLabel}>{item.label}</span>
          <CaretDownIcon
            className={styles.segmentChevron}
            size={12}
            weight="bold"
            aria-hidden="true"
          />
        </Button>
      )}
    >
      {(menu) => renderMenuItems(menu, actions)}
    </BusinessCascadingMenu>
  )

  return (
    <TopBarControlFrame
      className={styles.root}
      accent={variant !== 'dock'}
      data-variant={variant}
      data-space-dock-menu-open={
        variant === 'dock' && (systemMenuOpen || projectMenuOpen || browserMenuOpen)
      }
      title={items.find((item) => item.active)?.label}
    >
      <TopBarControlMain className={styles.main}>
        <div className={styles.segmentGroup} role="group" aria-label={t('workspace.select')}>
          {variant === 'dock' ? (
            <>
              {!!systemItem && (
                <div
                  className={cx('workspaceCell', 'workspaceCellSystem')}
                  data-menu-kind="system"
                  data-tour-id="workspace-dock-system"
                >
                  {!readOnly
                    ? renderSegmentMenu({
                        actions: systemMenuActions,
                        dataMenuKind: 'system',
                        item: systemItem,
                        open: systemMenuOpen,
                        setOpen: setSystemMenuOpen,
                        title: t(getWorkspaceSpaceDescriptor(WorkspaceSpaceKind.System).labelKey),
                      })
                    : renderSegmentButton(systemItem)}
                </div>
              )}
              {!!projectItem && (
                <div
                  className={styles.workspaceCell}
                  data-menu-kind="project"
                  data-tour-id="workspace-dock-project"
                >
                  {!readOnly
                    ? renderSegmentMenu({
                        actions: projectMenuActions,
                        dataMenuKind: 'project',
                        item: projectItem,
                        open: projectMenuOpen,
                        setOpen: setProjectMenuOpen,
                        title: t(getWorkspaceSpaceDescriptor(WorkspaceSpaceKind.Project).labelKey),
                      })
                    : renderSegmentButton(projectItem)}
                </div>
              )}
              {!!browserItem && (
                <div
                  className={styles.workspaceCell}
                  data-menu-kind="browser"
                  data-tour-id="workspace-dock-browser"
                >
                  {!readOnly
                    ? renderSegmentMenu({
                        actions: browserMenuActions,
                        dataMenuKind: 'browser',
                        item: browserItem,
                        open: browserMenuOpen,
                        setOpen: setBrowserMenuOpen,
                        title: t(getWorkspaceSpaceDescriptor(WorkspaceSpaceKind.Browser).labelKey),
                      })
                    : renderSegmentButton(browserItem)}
                </div>
              )}
            </>
          ) : (
            <>
              {items.map((item) => renderSegmentButton(item))}
              {!readOnly && (
                <BusinessCascadingMenu
                  open={menuOpen}
                  onOpenChange={setMenuOpen}
                  activeSubmenuId={null}
                  onActiveSubmenuChange={() => undefined}
                  onCloseSubmenus={() => undefined}
                  anchorClassName={styles.menuAnchor}
                  className={getTopBarControlPanelClassName(styles.menuPanel)}
                  side="bottom"
                  align="start"
                  sideOffset={10}
                  widthStrategy="content"
                  anchor={({ getAnchorProps }) => (
                    <Button
                      {...getAnchorProps<HTMLButtonElement>({
                        disabled: false,
                      })}
                      variant="ghost"
                      size="sm"
                      className={getTopBarControlMainButtonClassName(styles.menuButton)}
                      title={t('workspace.select')}
                      aria-label={t('workspace.select')}
                    >
                      <CaretDownIcon size={13} />
                    </Button>
                  )}
                >
                  {(menu) => renderMenuItems(menu, menuActions)}
                </BusinessCascadingMenu>
              )}
            </>
          )}
        </div>
      </TopBarControlMain>
    </TopBarControlFrame>
  )
}
