import { type ReactElement, useEffect, useState } from 'react'
import { useSessionEngineBinding } from '@mods/agent-engines/renderer/hooks/useSessionEngineBinding'
import { CaretDownIcon, CheckIcon, PlusIcon } from '@phosphor-icons/react'
import { StyleUtils } from '@velaros-ai/ui'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import {
  getTopBarControlMainButtonClassName,
  getTopBarControlPanelClassName,
  TopBarControlFrame,
  TopBarControlMain,
} from '@velaros-ai/ui/product/layout/TopBarControlFrame'
import {
  BusinessCascadingMenu,
  type BusinessCascadingMenuRenderProps,
} from '@velaros-ai/ui/product/menus/BusinessCascadingMenu'

import { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import {
  getWorkspaceSpaceBinding,
  getWorkspaceSpaceDescriptor,
  isRootBoundSpace,
  isSiteBoundSpace,
  isUnboundSpace,
} from '@components/business/workspace/workspaceSpaceDescriptors'
import { WorkspaceSpaceIcon } from '@components/business/workspace/WorkspaceSpaceIcon'
import { useRendererPreferences } from '@hooks/app/provider/AppConfigProvider'
import { useEnabledGatedWorkspaceSpaces } from '@hooks/workspace/useSpaceRuntimeGates'
import { useWorkspaceSessionControlViewModel } from '@hooks/workspace/useWorkspaceSessionControlViewModel'
import { OnboardingCloseWorkspaceDockMenusEventName } from '@utils/onboarding/onboardingInteractionEvents'
import { buildChatSpaceDockContributions } from '@/features/shell/contributions/builtinShellContributions'
import { materializeModShellDockContributions } from '@/features/shell/contributions/modShellContributionModel'
import { getShellContributionSpaceIconId } from '@/features/shell/contributions/shellContributionIcons'
import {
  resolveVisibleShellContributions,
} from '@/features/shell/contributions/shellContributionRegistry'
import {
  ShellDockContributionCell,
} from '@/features/shell/contributions/ShellContributionSurfaces'
import {
  useShellIntentPorts,
  useShellModOverview,
} from '@/features/shell/contributions/useShellContributions'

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
  // engine 段画的是**执行体的真 logo**（谁在跑这条会话），不是通用机器人；非 engine 空间这一格
  // 恒为 null，图标照旧按 descriptor 的图标名走。
  const engineBinding = useSessionEngineBinding(
    currentSession.activeMemberSessionId || currentSession.id
  )
  const [menuOpen, setMenuOpen] = useState(false)
  const [openDockMenuSpace, setOpenDockMenuSpace] = useState<Nullable<WorkspaceSpaceKind>>(null)
  const { debugFeaturesEnabled } = useRendererPreferences()
  const shellIntentPorts = useShellIntentPorts()
  const modShellOverview = useShellModOverview()
  // 门控空间的可见性一律走注册表 + 运行门探针：切换器不再认识具体空间，也不再各自
  // 内联读一次「外部引擎」开关。新增 gated 空间只要在注册表写清 runtimeGate，这里自动罩住。
  const enabledGatedSpaces = useEnabledGatedWorkspaceSpaces()

  useEffect(() => {
    const closeWorkspaceMenus = (): void => {
      setMenuOpen(false)
      setOpenDockMenuSpace(null)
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
    enabledGatedSpaces,
  })
  const menuActions = resolveChatSpaceSwitcherMenuActions({
    currentSession,
    workspace: {
      ...flyoutWorkspace,
      isBrowserStartPageActive: browserStartPageActive,
    },
    t,
    enabledGatedSpaces,
  })
  const menuActionsForSpace = (space: WorkspaceSpaceKind): ChatSpaceSwitcherMenuAction[] =>
    menuActions.filter((action) => action.space === space)

  const selectProjectChatContext = (targetPath: string): boolean =>
    onSelectProjectWorkspaceContext?.(targetPath) ?? true

  const selectBrowserChatContext = (
    url?: LooseOptional<string>,
    contextId?: LooseOptional<string>
  ): boolean => onSelectBrowserWorkspaceContext?.(url, contextId) ?? true

  const openProjectTarget = (targetPath: string): void => {
    if (!selectProjectChatContext(targetPath)) return

    void selectWorkspaceRootAndLeaveBrowserSite(targetPath)
  }

  const switchSpace = (item: ChatSpaceSwitcherItem): void => {
    if (readOnly || item.disabled) return

    // 空间可组装（宪章 §2）：切换行为按空间绑定语义分派（none/root/site），不再按枚举硬分派。
    switch (getWorkspaceSpaceBinding(item.space)) {
      case 'none':
        onCloseBrowserStartPage?.()
        onSelectSystemWorkspaceContext?.()
        void setSystemWorkspaceActive()
        return
      case 'root':
        onCloseBrowserStartPage?.()
        if (getWorkspaceSpaceDescriptor(item.space).availability === 'gated') {
          if (item.targetContextId) onSelectWorkspaceContext?.(item.targetContextId)
          else onAddWorkspace?.(item.space)
          return
        }
        if (!item.targetPath) return
        openProjectTarget(item.targetPath)
        return
      case 'site':
        if (!selectBrowserChatContext(item.targetUrl, item.targetContextId)) return
        if (!item.targetUrl) {
          onOpenBrowserStartPage?.()
          return
        }
        void enterBrowserSite(item.targetUrl)
        return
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
        if (getWorkspaceSpaceDescriptor(action.space).availability === 'gated') {
          onCloseBrowserStartPage?.()
          if (action.targetContextId) onSelectWorkspaceContext?.(action.targetContextId)
          else onAddWorkspace?.(action.space)
          return
        }
        if (!action.targetPath) return
        onCloseBrowserStartPage?.()
        openProjectTarget(action.targetPath)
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
        return
      // 门控空间的「添加」一律用动作自带的 space（动作是按注册表生成的），不回查任何常量。
      case 'add-engine':
        onCloseBrowserStartPage?.()
        onAddWorkspace?.(action.space)
        return
    }
  }
  const renderSegmentButton = (item: ChatSpaceSwitcherItem): ReactElement => {
    const disabled =
      readOnly ||
      (item.disabled && !item.active) ||
      (isSiteBoundSpace(item.space) && !item.targetUrl && !onOpenBrowserStartPage)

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
          <WorkspaceSpaceIcon
            space={item.space}
            engineId={engineBinding?.engineId}
            size={13}
            weight="bold"
          />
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
        const disabled = action.disabled
        // 仅添加动作保留 + 图标；已有工作区条目去掉左图标与右侧分类标志。
        const isAddAction =
          action.kind === 'add-system' ||
          action.kind === 'add-project' ||
          action.kind === 'add-browser' ||
          action.kind === 'add-engine'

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
            <span className={menu.classes.itemLabel}>{action.label}</span>
            {action.active && <CheckIcon className={styles.menuCheck} size={12} weight="bold" />}
          </Button>
        )
      })}
    </div>
  )
  const renderSegmentMenu = ({
    actions,
    item,
    open,
    setOpen,
    title,
  }: {
    actions: readonly ChatSpaceSwitcherMenuAction[]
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
          data-menu-kind={item.space}
          aria-pressed={item.active}
          title={`${item.detail}: ${item.label}`}
          aria-label={title}
        >
          <span className={styles.segmentGlyph} aria-hidden="true">
            <WorkspaceSpaceIcon
              space={item.space}
              engineId={engineBinding?.engineId}
              size={13}
              weight="bold"
            />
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

  /**
   * 官方空间项的 Dock 单元格（带级联菜单）—— 注册项的 `render` 位。
   *
   * 单元格里的菜单是**空间切换器的产品语义**，声明式词表表达不了；它是 bundled-official，
   * 按 10.1 属 T3 档，允许直接进渲染树。mod 的 Dock 项走注册表的声明式默认渲染。
   */
  const renderSpaceDockCell = (item: ChatSpaceSwitcherItem): ReactElement => (
    <div
      className={cx('workspaceCell', isUnboundSpace(item.space) && 'workspaceCellSystem')}
      data-menu-kind={item.space}
      data-tour-id={`workspace-dock-${item.space}`}
    >
      {!readOnly
        ? renderSegmentMenu({
            actions: menuActionsForSpace(item.space),
            item,
            open: openDockMenuSpace === item.space,
            setOpen: (open) => setOpenDockMenuSpace(open ? item.space : null),
            title: t(getWorkspaceSpaceDescriptor(item.space).labelKey),
          })
        : renderSegmentButton(item)}
    </div>
  )
  /**
   * **应用头部 Dock 的唯一渲染来源**（蓝图 §10.6 第一行）。
   *
   * `resolveChatSpaceSwitcherItems()` 保留为注册来源（它算的是「当前会话有哪些空间、各自
   * 什么状态」），但渲染侧不再 `items.map(...)`：官方空间项与 mod 的 Dock 项排在同一张
   * 有序注册表里，同一套 id 唯一性与错误边界。
   *
   * 条件求值上下文：Dock 表面只掌握**空间**与调试档两条事实；舞台相关的条件键
   * （stageVisible / stageOpen）在这里恒为 false，声明了它们的 Dock 项因此不显示（fail-closed）。
   */
  const dockContributions = resolveVisibleShellContributions(
    [
      ...buildChatSpaceDockContributions({
        items,
        getSpace: (item) => item.space,
        getLabel: (item) => item.label,
        getTooltip: (item) => `${item.detail}: ${item.label}`,
        isActive: (item) => item.active,
        isDisabled: (item) => readOnly || (item.disabled && !item.active),
        getIconId: getShellContributionSpaceIconId,
        renderCell: renderSpaceDockCell,
        onSelect: switchSpace,
      }),
      ...materializeModShellDockContributions(modShellOverview),
    ],
    'dock',
    {
      space: currentSession.space,
      stageVisible: false,
      stageOpen: false,
      hasProjectStage: isRootBoundSpace(currentSession.space),
      debugFeatures: debugFeaturesEnabled,
    }
  )

  return (
    <TopBarControlFrame
      className={styles.root}
      accent={variant !== 'dock'}
      data-variant={variant}
      data-space-dock-menu-open={variant === 'dock' && !!openDockMenuSpace}
      title={items.find((item) => item.active)?.label}
    >
      <TopBarControlMain className={styles.main}>
        <div className={styles.segmentGroup} role="group" aria-label={t('workspace.select')}>
          {variant === 'dock' ? (
            dockContributions.map((contribution) => (
              <ShellDockContributionCell
                key={contribution.id}
                contribution={contribution}
                ports={shellIntentPorts}
                cellClassName={cx('workspaceCell')}
                glyphClassName={styles.segmentGlyph}
                labelClassName={styles.segmentLabel}
                buttonClassName={getTopBarControlMainButtonClassName(cx('segment'))}
              />
            ))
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
