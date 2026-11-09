import { type ReactElement, useState } from 'react'
import { DotsThreeIcon } from '@phosphor-icons/react/dist/csr/DotsThree'
import { TerminalWindowIcon } from '@phosphor-icons/react/dist/csr/TerminalWindow'
import { WrenchIcon } from '@phosphor-icons/react/dist/csr/Wrench'

import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Popover, PopoverAnchor, PopoverContent } from '@velaros-ai/ui/primitives/overlays/Popover'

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
}

/**
 * 聊天页右上角的「⋯」溢出菜单 —— **低频开关的唯一收纳处**。
 *
 * 顶栏右侧原来是一排平铺图标：舞台按钮之外还挂着指令记账本、调试面板扳手。这些低频入口统一收进
 * 一个菜单，顶栏只留高频的舞台控制。长期记忆的开关与浏览在设置页，不在这里。
 */
export function ChatTopBarOverflowMenu({
  sessionId,
  sessionStarted,
  debugOpen,
  onToggleDebugPane,
}: ChatTopBarOverflowMenuProps): Nullable<ReactElement> {
  const { t } = useStableGlobalMessageTranslate()
  const { debugFeaturesEnabled } = useRendererPreferences()
  const commandConsoleOpen = useChatCommandConsoleOpen()
  // 有命令开着控制台收输入：「⋯」上挂个点，命令台那一行标出几条。
  const awaitingInput = useChatCommandConsoleAwaitingInput()
  const [open, setOpen] = useState(false)
  const showWorkspaceItems = sessionStarted
  const showDebugItem = debugFeaturesEnabled && !!onToggleDebugPane

  // 命令台恒在（它不依赖会话内容，空会话也能翻历史命令），所以这里不再判「全空则不渲染」。

  const menuLabel = t('chat.topBarMoreActions')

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
