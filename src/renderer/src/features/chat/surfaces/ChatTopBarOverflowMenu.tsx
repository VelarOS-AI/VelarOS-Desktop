import { type ReactElement, useState } from 'react'
import { DotsThreeIcon } from '@phosphor-icons/react/dist/csr/DotsThree'
import { TerminalWindowIcon } from '@phosphor-icons/react/dist/csr/TerminalWindow'
import { WrenchIcon } from '@phosphor-icons/react/dist/csr/Wrench'

import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Popover, PopoverAnchor, PopoverContent } from '@velaros-ai/ui/primitives/overlays/Popover'

import { ChromeBrowserIcon } from '@/components/ChromeBrowserIcon'
import { useRendererPreferences } from '@/hooks/app/provider/AppConfigProvider'
import { useStableGlobalMessageTranslate } from '@/hooks/useStableMessaging'

import {
  requestChatCommandConsoleOpen,
  useChatCommandConsoleAwaitingInput,
  useChatCommandConsoleOpen,
} from './chatCommandConsoleOpenStore'
import { WorkspaceNotebook } from './WorkspaceNotebook'

import styles from '@/styles/features/chat/ChatTopBarControls.module.css'

interface ChatTopBarOverflowMenuProps {
  sessionId: string
  /** 会话是否已经开始：没开始的会话没有指令可看。 */
  sessionStarted: boolean
  debugOpen: boolean
  onToggleDebugPane?: (open: boolean) => void
  onOpenBrowser(): Promise<boolean>
  browserBusy: boolean
}

/** 顶栏更多菜单，集中提供浏览器、工作笔记、命令台与调试入口。 */
export function ChatTopBarOverflowMenu({
  sessionId,
  sessionStarted,
  debugOpen,
  onToggleDebugPane,
  onOpenBrowser,
  browserBusy,
}: ChatTopBarOverflowMenuProps): ReactElement {
  const { t } = useStableGlobalMessageTranslate()
  const { debugFeaturesEnabled } = useRendererPreferences()
  const commandConsoleOpen = useChatCommandConsoleOpen()
  // 命令等待输入时，在入口和菜单项显示状态。
  const awaitingInput = useChatCommandConsoleAwaitingInput()
  const [open, setOpen] = useState(false)
  const showWorkspaceItems = sessionStarted
  const showDebugItem = debugFeaturesEnabled && !!onToggleDebugPane

  const menuLabel = t('chat.topBarMoreActions')
  const openBrowser = async (): Promise<void> => {
    if (await onOpenBrowser()) setOpen(false)
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <span className={styles.overflowAnchor}>
          <IconButton
            variant="ghost"
            size="icon-sm"
            className={styles.overflowButton}
            label={menuLabel}
            title={menuLabel}
            aria-expanded={open}
            aria-haspopup="menu"
            data-active={open}
            data-attention={awaitingInput > 0}
            data-tour-id="chat-topbar-more"
            onClick={() => setOpen((current) => !current)}
          >
            <DotsThreeIcon size={18} weight="bold" />
          </IconButton>
        </span>
      </PopoverAnchor>

      <PopoverContent
        align="end"
        side="bottom"
        sideOffset={8}
        widthStrategy="content"
        className={styles.overflowPanel}
      >
        <nav className={styles.overflowMenuList} aria-label={menuLabel}>
          <button
            type="button"
            role="menuitem"
            disabled={browserBusy}
            onClick={() => void openBrowser()}
          >
            <ChromeBrowserIcon size={17} />
            <span>{t('workbench.browser')}</span>
          </button>
          {showWorkspaceItems && <WorkspaceNotebook sessionId={sessionId} />}
          <button
            type="button"
            role="menuitem"
            data-active={commandConsoleOpen}
            onClick={() => {
              requestChatCommandConsoleOpen()
              setOpen(false)
            }}
          >
            <TerminalWindowIcon size={17} />
            <span>{t('commandConsole.title')}</span>
            {awaitingInput > 0 && (
              <span
                className={styles.overflowBadge}
                title={t('commandConsole.awaitingInput', { count: awaitingInput })}
              >
                {awaitingInput}
              </span>
            )}
          </button>
          {showDebugItem && (
            <button
              type="button"
              role="menuitem"
              data-active={debugOpen}
              onClick={() => {
                onToggleDebugPane?.(!debugOpen)
                setOpen(false)
              }}
            >
              <WrenchIcon size={17} weight="bold" />
              <span>{t('debug.panelLabel')}</span>
            </button>
          )}
        </nav>
      </PopoverContent>
    </Popover>
  )
}
