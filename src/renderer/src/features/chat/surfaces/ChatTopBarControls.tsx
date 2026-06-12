import { lazy, type ReactElement, Suspense, useState } from 'react'
import { DotsThreeIcon, GearSixIcon, WrenchIcon } from '@phosphor-icons/react'
import { useNavigate } from 'react-router-dom'

import type { ChatMessage } from '@velaros/core/types'
import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'

import {
  BusinessCascadingMenu,
  BusinessCascadingMenuItem,
} from '@components/business/menu'
import { ChatContextUsageIndicator } from '@components/chat/ChatContextUsageIndicator'
import { useI18n } from '@/i18n'

import { ChatSpaceSwitcher } from './ChatSpaceSwitcher'

import styles from '@/styles/features/chat/ChatTopBarControls.module.css'

const LazyChatSessionBranchTopBarControl = lazy(async () =>
  import('@components/chat/ChatSessionBranchTopBarControl').then((module) => ({
    default: module.ChatSessionBranchTopBarControl,
  }))
)

interface ChatTopBarControlsSession {
  id: string
  kind: 'chat' | 'dev'
  projectRef: Nullable<string>
  workspaceVersion: number
}

interface ChatTopBarControlsProps {
  currentSession: ChatTopBarControlsSession
  enabled: boolean
  debugOpen: boolean
  isBrowserLayoutActive: boolean
  isChatPage: boolean
  isWorkspaceSwitchLocked: boolean
  messages: ChatMessage[]
  sessions: ChatTopBarControlsSession[]
  onBindActiveSessionProject: (projectRef: string) => boolean
  onDebugOpenChange: (open: boolean | ((previous: boolean) => boolean)) => void
  onOpenProjectSession: (projectRef: string) => string
}

export function ChatTopBarControls({
  currentSession,
  debugOpen,
  enabled,
  isBrowserLayoutActive,
  isChatPage,
  isWorkspaceSwitchLocked,
  messages,
  sessions,
  onBindActiveSessionProject,
  onDebugOpenChange,
  onOpenProjectSession,
}: ChatTopBarControlsProps): Nullable<ReactElement> {
  const { t } = useI18n()
  const navigate = useNavigate()
  const [overflowOpen, setOverflowOpen] = useState(false)
  if (!enabled) return null

  const showDebugOverflow = !isBrowserLayoutActive && (isChatPage || currentSession.kind === 'dev')
  const showOverflow = showDebugOverflow

  return (
    <>
      {!isBrowserLayoutActive && (isChatPage || !messages.isEmpty) ? (
        <div className={styles.topBarWorkspaceControls}>
          {!messages.isEmpty ? (
            <ChatSpaceSwitcher
              currentSession={currentSession}
              refreshKey={currentSession.workspaceVersion}
              readOnly={isWorkspaceSwitchLocked}
              sessions={sessions}
              onBindActiveSessionProject={onBindActiveSessionProject}
              onOpenProjectSession={onOpenProjectSession}
            />
          ) : null}
          {isChatPage ? (
            <Suspense fallback={null}>
              <LazyChatSessionBranchTopBarControl />
            </Suspense>
          ) : null}
          {isChatPage ? <ChatContextUsageIndicator variant="icon" /> : null}
          {showOverflow ? (
            <BusinessCascadingMenu
              open={overflowOpen}
              onOpenChange={setOverflowOpen}
              activeSubmenuId={null}
              onActiveSubmenuChange={() => undefined}
              onCloseSubmenus={() => undefined}
              anchorClassName={styles.overflowAnchor}
              className={styles.overflowPanel}
              side="bottom"
              align="end"
              sideOffset={10}
              widthStrategy="content"
              anchor={({ getAnchorProps }) => (
                <IconButton
                  {...getAnchorProps<HTMLButtonElement>()}
                  className={styles.overflowButton}
                  label={t('topBar.moreActions')}
                  title={t('topBar.moreActions')}
                  size="icon-sm"
                  variant="ghost"
                  aria-pressed={overflowOpen}
                >
                  <DotsThreeIcon size={17} weight="bold" />
                </IconButton>
              )}
            >
              {(menu) => (
                <div
                  {...menu.getPrimaryPanelProps({
                    role: 'menu',
                    className: styles.overflowMenuList,
                  })}
                >
                  <BusinessCascadingMenuItem
                    menu={menu}
                    interaction="leaf"
                    icon={<GearSixIcon size={15} weight="bold" />}
                    label={t('common.settings')}
                    onClick={() => {
                      menu.close()
                      void navigate('/settings?tab=permissions')
                    }}
                  />
                  {showDebugOverflow ? (
                    <BusinessCascadingMenuItem
                      menu={menu}
                      interaction="leaf"
                      icon={<WrenchIcon size={15} weight="bold" />}
                      label={t('debug.openPanel')}
                      selected={debugOpen}
                      onClick={() => {
                        menu.close()
                        onDebugOpenChange((open) => !open)
                      }}
                    />
                  ) : null}
                </div>
              )}
            </BusinessCascadingMenu>
          ) : null}
        </div>
      ) : null}
    </>
  )
}
