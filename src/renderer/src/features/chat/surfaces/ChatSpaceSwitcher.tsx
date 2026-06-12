import { type ReactElement, useState } from 'react'
import { CaretDownIcon, CheckIcon } from '@phosphor-icons/react'

import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import { Button } from '@velaros/ui/primitives/buttons/Button'

import { BusinessCascadingMenu } from '@components/business/menu'
import {
  getTopBarControlMainButtonClassName,
  getTopBarControlPanelClassName,
  TopBarControlFrame,
  TopBarControlMain,
} from '@components/business/topbar'
import { useWorkspaceSessionControlViewModel } from '@hooks/workspace/useWorkspaceSessionControlViewModel'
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
  sessions: readonly ChatSpaceSwitcherSessionContext[]
  refreshKey?: number
  readOnly?: boolean
  onBindActiveSessionProject: (projectRef: string) => boolean
  onOpenProjectSession: (projectRef: string) => string
}

function getSpaceGlyph(space: WorkspaceSpaceKind): string {
  switch (space) {
    case WorkspaceSpaceKind.System:
      return '⌂'
    case WorkspaceSpaceKind.Project:
      return '▣'
    case WorkspaceSpaceKind.Browser:
      return '◎'
  }
}

function getMenuActionGlyph(action: ChatSpaceSwitcherMenuAction): string {
  if (action.kind === 'add-project') return '+'

  return getSpaceGlyph(action.space)
}

export function ChatSpaceSwitcher({
  currentSession,
  refreshKey,
  sessions,
  onBindActiveSessionProject,
  onOpenProjectSession,
  readOnly = false,
}: ChatSpaceSwitcherProps): ReactElement {
  const [menuOpen, setMenuOpen] = useState(false)
  const {
    t,
    flyoutWorkspace,
    pickProjectDirectory,
    selectWorkspaceRootAndLeaveBrowserSite,
    enterBrowserSite,
    setSystemWorkspaceActive,
  } = useWorkspaceSessionControlViewModel({
    sessionId: currentSession.id,
    refreshKey,
    readOnly,
  })
  const items = resolveChatSpaceSwitcherItems({
    currentSession,
    sessions,
    workspace: flyoutWorkspace,
    t,
  })
  const menuActions = resolveChatSpaceSwitcherMenuActions({
    currentSession,
    sessions,
    workspace: flyoutWorkspace,
    t,
  })

  const openProjectTarget = (targetPath: string): void => {
    const currentProjectRef = currentSession.projectRef?.trim() || null

    if (currentProjectRef && currentProjectRef !== targetPath) {
      onOpenProjectSession(targetPath)
      return
    }

    if (!currentProjectRef && !onBindActiveSessionProject(targetPath)) return

    void selectWorkspaceRootAndLeaveBrowserSite(targetPath).catch(() => undefined)
  }

  const switchSpace = (item: ChatSpaceSwitcherItem): void => {
    if (readOnly || item.disabled) return

    switch (item.space) {
      case WorkspaceSpaceKind.System:
        void setSystemWorkspaceActive()
        return
      case WorkspaceSpaceKind.Project:
        if (!item.targetPath) return
        openProjectTarget(item.targetPath)
        return
      case WorkspaceSpaceKind.Browser:
        if (!item.targetUrl) return
        void enterBrowserSite(item.targetUrl)
    }
  }
  const executeMenuAction = (action: ChatSpaceSwitcherMenuAction): void => {
    if (readOnly || action.disabled) return

    switch (action.kind) {
      case 'system':
        void setSystemWorkspaceActive()
        return
      case 'project-root':
        if (!action.targetPath) return
        openProjectTarget(action.targetPath)
        return
      case 'browser-site':
        if (!action.targetUrl) return
        void enterBrowserSite(action.targetUrl)
        return
      case 'add-project':
        void pickProjectDirectory()
          .then((pickedPath) => {
            if (pickedPath) {
              onOpenProjectSession(pickedPath)
            }
          })
          .catch(() => undefined)
    }
  }

  return (
    <TopBarControlFrame className={styles.root} title={items.find((item) => item.active)?.label}>
      <TopBarControlMain className={styles.main}>
        <div className={styles.segmentGroup} role="group" aria-label={t('workspace.systemRoot')}>
          {items.map((item) => {
            const disabled = readOnly || item.disabled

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
                  {getSpaceGlyph(item.space)}
                </span>
                <span className={styles.segmentLabel}>{item.label}</span>
              </Button>
            )
          })}
          {!readOnly ? (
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
                    disabled: flyoutWorkspace.isMutating,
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
              {(menu) => (
                <div {...menu.getPrimaryPanelProps({ role: 'menu', className: styles.menuList })}>
                  {menuActions.map((action) => (
                    <Button
                      key={`${action.kind}:${action.targetPath ?? action.targetUrl ?? action.space}`}
                      variant="ghost"
                      size="sm"
                      {...menu.getLeafItemProps<HTMLButtonElement>({
                        className: `${menu.classes.item} ${styles.menuItem}`,
                        role: 'menuitem',
                      })}
                      data-selected={action.active ? 'true' : undefined}
                      disabled={action.disabled}
                      title={action.targetPath ?? action.targetUrl ?? action.detail}
                      onClick={() => {
                        if (action.disabled) return

                        menu.close()
                        executeMenuAction(action)
                      }}
                    >
                      <span className={styles.menuGlyph} aria-hidden="true">
                        {getMenuActionGlyph(action)}
                      </span>
                      <span className={menu.classes.itemLabel}>{action.label}</span>
                      <span className={styles.menuDetail}>{action.detail}</span>
                      {action.active ? <CheckIcon size={12} weight="bold" /> : null}
                    </Button>
                  ))}
                </div>
              )}
            </BusinessCascadingMenu>
          ) : null}
        </div>
      </TopBarControlMain>
    </TopBarControlFrame>
  )
}
