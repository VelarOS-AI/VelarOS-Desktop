import { type ReactElement, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowRightIcon, ChatCircleIcon } from '@phosphor-icons/react'
import { serializeAgentSurfaceContextSnapshot } from '@velaros-ai/agent/protocol'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'

import { createLinkedChatPopoutWindowFrameName } from '@shared/constants/windows'
import { ChatSessionPaneSurface } from '@/features/chat/surfaces/ChatSessionPaneSurface'
import { PageTopBarControlsHostId } from '@/features/chat/surfaces/chatTopBarControlsHost'
import { LinkedChatPanel, LinkedChatPopout } from '@/features/chat/surfaces/LinkedChatPanel'
import { useStageSideChatWidth } from '@/features/chat/surfaces/useStageSideChatWidth'
import { useModToolCardRegistrations } from '@/features/shell/contributions/modToolCardChannel'
import { useShellModOverview } from '@/features/shell/contributions/useShellContributions'
import { useI18n } from '@/i18n'
import type { PageHostAgentChatPanelProps } from '@/pages/registry/pageTypes'

import { useAgentSurfaceSession } from './hooks/useAgentSurfaceSession'

import styles from './DesktopModAgentChatPanel.module.css'
import chatWindowStyles from '@/styles/components/chat/ChatWindow.module.css'

/**
 * 给可信编译期 Mod 的通用 Agent 会话表面。
 *
 * Mod 只拿到一个 React component port；会话、模型、执行、确认、工具卡与 composer 仍由 Host
 * 持有。这里不解释任何领域状态，也不为某个 Mod 创建第二套聊天运行时。
 */
export function DesktopModAgentChatPanel({
  agentSurface,
  surfaceContext,
  title,
  composerPlaceholder,
  ariaLabel = 'Agent chat',
  emptyState,
  onOpenSettingsLocation,
}: PageHostAgentChatPanelProps): ReactElement {
  const { id: surfaceId, defaultSkillIds: productSkillIds } = agentSurface
  const { t } = useI18n()
  const [panelOpen, setPanelOpen] = useState(true)
  const [popoutOpen, setPopoutOpen] = useState(false)
  const [toggleHost, setToggleHost] = useState<Nullable<HTMLElement>>(null)
  const panelVisible = panelOpen && !popoutOpen
  const sideChat = useStageSideChatWidth(panelVisible)
  const { composer, conversation, execution, session } = useAgentSurfaceSession({
    agentSurfaceId: surfaceId,
    productSkillIds,
    surfaceContextBlock: serializeAgentSurfaceContextSnapshot(surfaceContext),
    composerPlaceholder,
    onOpenSettingsLocation,
  })
  const modShellOverview = useShellModOverview()
  useModToolCardRegistrations(modShellOverview)
  const resolvedTitle = title?.trim() || t('chat.linkedChat')
  const popoutWindowName = createLinkedChatPopoutWindowFrameName(surfaceId)

  useEffect(() => {
    setToggleHost(document.getElementById(PageTopBarControlsHostId))
  }, [])

  const emptyConversation = session.messages.length === 0

  const chatEmptyState = emptyConversation && emptyState && (
    <div className={styles.emptyState}>
      <div className={styles.emptyStateContent}>
        <div className={styles.emptyStateIcon}>
          {emptyState.icon ?? <ChatCircleIcon size={22} />}
        </div>
        <strong>{emptyState.title}</strong>
        {emptyState.description && <p>{emptyState.description}</p>}
        {!!emptyState.suggestions?.length && (
          <div className={styles.suggestions}>
            {emptyState.suggestions.map((suggestion) => (
              <button
                key={suggestion.prompt}
                type="button"
                onClick={() => composer.control.input.input.onValueChange(suggestion.prompt)}
              >
                <span>{suggestion.label}</span>
                <ArrowRightIcon size={14} />
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  )

  const chatPane = (
    <div className={styles.chatPane}>
      <ChatSessionPaneSurface
        capabilities={{ composer, execution }}
        composerControl={composer.control}
        composerDensity="compact"
        conversation={conversation.conversationState}
        conversationRefreshKey={`${session.id}:${session.workspaceVersion}`}
        followLocked={conversation.followLocked}
        // Mod 页面拿到的是嵌入式会话表面，不是完整聊天首页。空会话直接画转录区与底部输入框，
        // 不把「日常任务 / 项目开发」等 Host 工作区落地页嵌进领域页面。
        isLanding={false}
        scrollRef={conversation.scrollRef}
        sessionId={session.id}
        showLandingWorkspaceControl={false}
        variant="side"
        workspaceSpace={session.space}
        workspaceVersion={session.workspaceVersion}
        onFollowLockedChange={conversation.setFollowLocked}
      />
      {chatEmptyState}
    </div>
  )

  const restorePanel = (): void => {
    setPopoutOpen(false)
    setPanelOpen(true)
  }

  const togglePanel = (): void => {
    if (panelVisible) {
      setPanelOpen(false)
      return
    }
    restorePanel()
  }

  const toggleButton = (
    <IconButton
      label={panelVisible ? t('chat.hideLinkedChat') : t('chat.showLinkedChat')}
      title={panelVisible ? t('chat.hideLinkedChat') : t('chat.showLinkedChat')}
      size="icon-sm"
      variant="ghost"
      aria-pressed={panelVisible}
      data-active={panelVisible}
      onClick={togglePanel}
    >
      <ChatCircleIcon size={18} />
    </IconButton>
  )

  return (
    <>
      <section
        className={
          panelVisible
            ? `${styles.root} ${chatWindowStyles.stageResizableSidePane}`
            : `${styles.root} ${styles.hidden}`
        }
        style={panelVisible ? sideChat.style : undefined}
        data-agent-chat-open={panelVisible}
        aria-label={ariaLabel}
      >
        {panelVisible && (
          <>
            <div
              className={chatWindowStyles.stageSideChatResizeHandle}
              role="separator"
              aria-orientation="vertical"
              aria-label={t('chat.resizeLinkedChat')}
              onPointerDown={sideChat.onResizePointerDown}
            >
              <span className={chatWindowStyles.stageSideChatResizeHandleBar} />
            </div>
            <LinkedChatPanel
              title={resolvedTitle}
              chatPane={chatPane}
              toggleNavigatorLabel={t('chat.toggleScrollNavigator')}
              openPopoutLabel={t('chat.openLinkedChatWindow')}
              onOpenPopout={() => setPopoutOpen(true)}
            />
          </>
        )}
      </section>
      {toggleHost ? createPortal(toggleButton, toggleHost) : null}
      <LinkedChatPopout
        title={resolvedTitle}
        windowName={popoutWindowName}
        chatPane={chatPane}
        isOpen={popoutOpen}
        onClose={() => setPopoutOpen(false)}
      />
    </>
  )
}
