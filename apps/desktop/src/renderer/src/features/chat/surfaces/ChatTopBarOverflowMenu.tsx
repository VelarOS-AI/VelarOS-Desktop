import { type ReactElement, useState } from 'react'
import {
  CheckIcon,
  DotsThreeIcon,
  HardDrivesIcon,
  SpinnerGapIcon,
  TerminalWindowIcon,
  TrashIcon,
  WrenchIcon,
} from '@phosphor-icons/react'
import { AppError } from '@velaros-ai/core/error'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Popover, PopoverAnchor, PopoverContent } from '@velaros-ai/ui/primitives/overlays/Popover'

import {
  useExcludeSessionFromMemory,
  useMemorySessionExclusionSupport,
} from '@hooks/settings/useMemorySessionExclusion'
import { useSessionMemoryCapture } from '@hooks/settings/useSessionMemoryCapture'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import { useRendererPreferences } from '@/hooks/app/provider/AppConfigProvider'

import {
  toggleChatCommandConsoleOpen,
  useChatCommandConsoleOpen,
} from './chatCommandConsoleOpenStore'
import { WorkspaceDirectiveNotebook } from './WorkspaceDirectiveNotebook'

import styles from '@/styles/features/chat/ChatTopBarControls.module.css'

interface ChatTopBarOverflowMenuProps {
  sessionId: string
  /** 会话是否已经开始：没开始的会话既没有记忆可撤，也没有指令可看。 */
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
 * 会话记忆的撤出入口则远在侧边栏那条会话的悬浮按钮里（同一件事分两个地方找）。
 * 这三格的共同点是**低频且与舞台布局无关**，所以收进一个菜单：顶栏只留高频的舞台控制，
 * 三格各自的可见性条件不变（后端不支持 govern 就没有记忆项；非调试档就没有扳手）。
 *
 * 菜单项全空时整个按钮不渲染——一个点开只有空面板的「⋯」比没有更坏。
 */
export function ChatTopBarOverflowMenu({
  sessionId,
  sessionStarted,
  directivesSupported,
  debugOpen,
  onToggleDebugPane,
}: ChatTopBarOverflowMenuProps): Nullable<ReactElement> {
  const { t, messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const { debugFeaturesEnabled } = useRendererPreferences()
  const canExcludeFromMemory = useMemorySessionExclusionSupport()
  const excludeSessionFromMemory = useExcludeSessionFromMemory()
  const commandConsoleOpen = useChatCommandConsoleOpen()
  const memoryCapture = useSessionMemoryCapture(sessionId)
  const [open, setOpen] = useState(false)
  const [excludingFromMemory, setExcludingFromMemory] = useState(false)
  const showMemoryItem = sessionStarted && canExcludeFromMemory
  const showDirectivesItem = sessionStarted && directivesSupported
  const showDebugItem = debugFeaturesEnabled && !!onToggleDebugPane

  /**
   * 「不要记住这段对话」——`govern` 动词的**唯一用户入口**。
   *
   * 自动采集是全局开关，撤回粒度必须落在会话上：没有这个入口，用户说「刚才那段别记」时
   * 只能整个关掉记忆，或者让 agent 逐条猜 id 去归档。
   *
   * 结果按真实条数分档说话：撤出 0 条不说「已撤出」（这段对话本来就没产生记忆），
   * 后端不支持也如实说——静默成功会让用户以为记忆少了一段，其实一条没动。
   */
  const handleExcludeFromMemory = async (): Promise<void> => {
    if (excludingFromMemory) return

    setExcludingFromMemory(true)
    try {
      const summary = await excludeSessionFromMemory(sessionId)
      messageLatest.current.open({
        title: !summary.supported
          ? tLatest.current('sidebar.excludeFromMemoryUnsupported')
          : summary.excludedCount === 0
            ? tLatest.current('sidebar.excludeFromMemoryEmpty')
            : tLatest.current('sidebar.excludeFromMemorySuccess', {
                count: summary.excludedCount,
              }),
        tone: summary.supported && summary.excludedCount > 0 ? 'success' : 'info',
      })
      setOpen(false)
    } catch (error) {
      const appError = AppError.from(error)
      messageLatest.current.open({
        title: tLatest.current('sidebar.excludeFromMemoryErrorTitle'),
        description:
          appError.message.trim() || tLatest.current('sidebar.excludeFromMemoryErrorFallback'),
        tone: 'error',
        showClose: true,
      })
    } finally {
      setExcludingFromMemory(false)
    }
  }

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
          {showMemoryItem && (
            <div className={styles.overflowMemoryRow}>
              {/*
                主体是「允许自动记忆」的勾选位，默认跟随全局采集开关；右侧那颗是**另一件事**
                ——删掉这条对话已经产生的记忆。两者刻意不合并：关掉开关只是以后不再记，
                已经记下的东西还在；用户想清掉旧的必须有一个明说的动作。
              */}
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={memoryCapture.state?.enabled ?? true}
                disabled={memoryCapture.pending || !memoryCapture.state}
                onClick={() =>
                  void memoryCapture.setEnabled(!(memoryCapture.state?.enabled ?? true))
                }
              >
                <HardDrivesIcon size={17} />
                <span>{t('chat.sessionMemoryCapture')}</span>
                <span
                  className={styles.overflowCheck}
                  data-checked={memoryCapture.state?.enabled ?? true}
                  aria-hidden="true"
                >
                  {!!(memoryCapture.state?.enabled ?? true) && <CheckIcon size={12} weight="bold" />}
                </span>
              </button>
              <button
                type="button"
                role="menuitem"
                className={styles.overflowRowAction}
                title={t('chat.sessionMemoryDelete')}
                aria-label={t('chat.sessionMemoryDelete')}
                disabled={excludingFromMemory}
                onClick={() => void handleExcludeFromMemory()}
              >
                {excludingFromMemory ? (
                  <SpinnerGapIcon size={15} className={styles.overflowMenuSpinner} />
                ) : (
                  <TrashIcon size={15} />
                )}
              </button>
            </div>
          )}
          {showDirectivesItem && <WorkspaceDirectiveNotebook sessionId={sessionId} />}
          <button
            type="button"
            role="menuitem"
            data-active={commandConsoleOpen}
            onClick={() => {
              toggleChatCommandConsoleOpen()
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
