import { type ReactElement, useState } from 'react'
import {
  CheckIcon,
  DotsThreeIcon,
  HardDrivesIcon,
  TerminalWindowIcon,
  WrenchIcon,
} from '@phosphor-icons/react'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Popover, PopoverAnchor, PopoverContent } from '@velaros-ai/ui/primitives/overlays/Popover'

import { useSessionMemoryCapture } from '@hooks/settings/useSessionMemoryCapture'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import { useRendererPreferences } from '@/hooks/app/provider/AppConfigProvider'

import {
  requestChatCommandConsoleOpen,
  useChatCommandConsoleOpen,
} from './chatCommandConsoleOpenStore'
import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { ContextSourcesNotebook } from './ContextSourcesNotebook'
import { WorkspaceDirectiveNotebook } from './WorkspaceDirectiveNotebook'
import { SessionApprovalPanel } from './SessionApprovalPanel'

import styles from '@/styles/features/chat/ChatTopBarControls.module.css'

interface ChatTopBarOverflowMenuProps {
  sessionId: string
  space: WorkspaceSpaceKind
  /** 会话是否已经开始：没开始的会话不提供会话级自动记忆开关，也没有指令可看。 */
  sessionStarted: boolean
  /** 当前空间是否有 Velar 侧的工作区指令（外部引擎空间没有）。 */
  directivesSupported: boolean
  debugOpen: boolean
  onToggleDebugPane?: (open: boolean) => void
}

/**
 * 聊天页右上角的「⋯」溢出菜单 —— **低频开关的唯一收纳处**。
 *
 * 顶栏右侧原来是一排平铺图标：舞台按钮之外还挂着指令记账本、调试面板扳手，
 * 会话级自动记忆开关也与舞台布局无关。这些低频入口统一收进一个菜单，顶栏只留高频的舞台控制；
 * 这里的记忆项只控制之后是否自动记忆，不承担删除既有记忆的职责。
 *
 * 菜单项全空时整个按钮不渲染——一个点开只有空面板的「⋯」比没有更坏。
 */
export function ChatTopBarOverflowMenu({
  sessionId,
  space,
  sessionStarted,
  directivesSupported,
  debugOpen,
  onToggleDebugPane,
}: ChatTopBarOverflowMenuProps): Nullable<ReactElement> {
  const { t } = useStableGlobalMessageTranslate()
  const { debugFeaturesEnabled } = useRendererPreferences()
  const commandConsoleOpen = useChatCommandConsoleOpen()
  const memoryCapture = useSessionMemoryCapture(sessionId)
  const [open, setOpen] = useState(false)
  const showMemoryItem = !!sessionId
  const showDirectivesItem = sessionStarted && directivesSupported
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
          {showMemoryItem &&
            [
              {
                key: 'recall',
                label: t('chat.sessionMemoryRecall'),
                enabled: memoryCapture.state?.recallEnabled ?? true,
                set: memoryCapture.setRecallEnabled,
              },
              {
                key: 'capture',
                label: t('chat.sessionMemoryCapture'),
                enabled: memoryCapture.state?.enabled ?? true,
                set: memoryCapture.setEnabled,
              },
            ].map((item) => (
              <button
                key={item.key}
                type="button"
                role="menuitemcheckbox"
                aria-checked={item.enabled}
                disabled={memoryCapture.pending || !memoryCapture.state}
                onClick={() => void item.set(!item.enabled)}
              >
                <HardDrivesIcon size={17} />
                <span>{item.label}</span>
                <span
                  className={styles.overflowCheck}
                  data-checked={item.enabled}
                  aria-hidden="true"
                >
                  {item.enabled && <CheckIcon size={12} weight="bold" />}
                </span>
              </button>
            ))}
          {showMemoryItem && memoryCapture.error && <p role="alert">{memoryCapture.error}</p>}
          <ContextSourcesNotebook sessionId={sessionId} space={space} />
          {showDirectivesItem && <WorkspaceDirectiveNotebook sessionId={sessionId} />}
          {showDirectivesItem && <SessionApprovalPanel sessionId={sessionId} />}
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
