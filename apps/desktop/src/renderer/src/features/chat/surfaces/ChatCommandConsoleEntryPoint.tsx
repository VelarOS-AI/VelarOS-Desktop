import { lazy, type ReactElement, Suspense, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { TerminalWindowIcon } from '@phosphor-icons/react'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'

import type { ChatMessage } from '@hooks/chat/runtime/models/chatTypes'
import { useI18n } from '@/i18n'

import styles from '@/styles/features/chat/ChatCommandConsole.module.css'

const DefaultTopBarHostId = 'chat-workspace-stage-topbar-controls'
const LazyChatCommandConsoleSurface = lazy(async () =>
  import('./ChatCommandConsoleSurface').then((module) => ({
    default: module.ChatCommandConsoleSurface,
  }))
)

interface ChatCommandConsoleEntryPointProps {
  activeProjectRootPath: Nullable<string>
  messages: ChatMessage[]
  sessionId: string
  sessionRootPath: Nullable<string>
  topBarHostId?: string
}

/**
 * PERF GUARD: 常驻入口只保留轻量按钮；命令详情、后台任务订阅与拖拽面板在首次打开后加载。
 * 不要让 ChatPage 直接渲染 ChatCommandConsoleSurface，否则关闭状态也会加载完整命令台。
 */
export function ChatCommandConsoleEntryPoint({
  activeProjectRootPath,
  messages,
  sessionId,
  sessionRootPath,
  topBarHostId = DefaultTopBarHostId,
}: ChatCommandConsoleEntryPointProps): ReactElement {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const [topBarHost, setTopBarHost] = useState<Nullable<HTMLElement>>(null)

  useEffect(() => {
    setTopBarHost(document.getElementById(topBarHostId))
  }, [topBarHostId])

  const trigger = (
    <IconButton
      variant="ghost"
      size="icon-sm"
      className={styles.topBarButton}
      title={t('commandConsole.title')}
      label={t('commandConsole.title')}
      aria-pressed={open}
      data-active={open}
      onClick={() => setOpen((current) => !current)}
    >
      <TerminalWindowIcon size={18} />
    </IconButton>
  )

  return (
    <>
      {topBarHost ? createPortal(trigger, topBarHost) : null}
      {open && (
        <Suspense fallback={null}>
          <LazyChatCommandConsoleSurface
            activeProjectRootPath={activeProjectRootPath}
            messages={messages}
            open
            sessionId={sessionId}
            sessionRootPath={sessionRootPath}
            showTrigger={false}
            onOpenChange={setOpen}
          />
        </Suspense>
      )}
    </>
  )
}
