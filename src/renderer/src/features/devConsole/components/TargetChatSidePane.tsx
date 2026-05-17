import {
  type FC,
  lazy,
  type LazyExoticComponent,
  type ReactElement,
  type RefObject,
  Suspense,
} from 'react'
import { ArrowsInSimpleIcon, ArrowsOutSimpleIcon } from '@phosphor-icons/react'

import { IconButton, Paragraph } from '@velaros/ui-foundation'

import { ChatConversationSkeleton } from '@components/chat/conversation/cards/ChatConversationSkeleton'
import type {
  ChatConversationPaneProps,
  ChatConversationState,
} from '@components/chat/conversation/layout/ChatConversationPane'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'

import styles from '@/styles/features/devConsole/DevConsolePage.module.css'

const LazyChatConversationPane = lazy(async () => {
  const module = await import('@components/chat/conversation/layout/ChatConversationPane')

  return { default: module.ChatConversationPane }
}) as LazyExoticComponent<FC<ChatConversationPaneProps>>

export interface TargetChatSidePaneProps {
  fullscreen: boolean
  onToggleFullscreen: () => void
  subtitleBranchName?: LooseOptional<string>
  conversation: ChatConversationState
  composer: ReactElement
  scrollRef: RefObject<Nullable<HTMLDivElement>>
}

export function TargetChatSidePane({
  fullscreen,
  onToggleFullscreen,
  subtitleBranchName,
  conversation,
  composer,
  scrollRef,
}: TargetChatSidePaneProps): ReactElement {
  const { t } = useStableGlobalMessageTranslate()

  return (
    <div className={styles.targetChatPane}>
      <header className={styles.targetChatHeader}>
        <div className={styles.targetChatHeaderCopy}>
          <h2 className={styles.targetChatTitle}>{t('devConsole.targetChatTitle')}</h2>
          <Paragraph spacing="none" className={styles.targetChatSubtitle}>
            {subtitleBranchName ?? t('devConsole.targetChatTargetUnavailable')}
          </Paragraph>
        </div>
        <IconButton
          variant="ghost"
          size="icon-sm"
          label={
            fullscreen
              ? t('devConsole.targetChatExitFullscreen')
              : t('devConsole.targetChatFullscreen')
          }
          title={
            fullscreen
              ? t('devConsole.targetChatExitFullscreen')
              : t('devConsole.targetChatFullscreen')
          }
          onClick={onToggleFullscreen}
        >
          {fullscreen ? <ArrowsInSimpleIcon size={14} /> : <ArrowsOutSimpleIcon size={14} />}
        </IconButton>
      </header>
      <div className={styles.targetChatConversation}>
        <Suspense fallback={<ChatConversationSkeleton />}>
          <LazyChatConversationPane
            variant="side"
            conversation={conversation}
            composer={composer}
            scrollRef={scrollRef}
          />
        </Suspense>
      </div>
    </div>
  )
}
