import type { ReactElement } from 'react'

import { StyleUtils } from '@utils/style/style.utils'
import { useI18n } from '@/i18n/core/I18nProvider'

import styles from '@/styles/components/chat/conversation/cards/ChatConversationSkeleton.module.css'

interface ChatConversationSkeletonProps {
  variant?: 'default' | 'side'
  composer?: ReactElement | null
}

/**
 * 聊天区域加载骨架。
 * 显示固定的三气泡占位，session 数据从磁盘加载完成后自动替换。
 */
function ChatConversationSkeleton({
  variant = 'default',
  composer,
}: ChatConversationSkeletonProps): ReactElement {
  const { t } = useI18n()
  const isSide = variant === 'side'

  return (
    <section className={styles.root} aria-busy="true" aria-label={t('chat.loadingConversation')}>
      <div className={styles.messageList}>
        <div
          className={StyleUtils.cx(styles.messageListInner, isSide && styles.messageListInnerSide)}
        >
          <div className={styles.row}>
            <div className={StyleUtils.cx(styles.bubble, isSide && styles.bubbleCompact)} />
          </div>
          <div className={StyleUtils.cx(styles.row, styles.rowUser)}>
            <div className={StyleUtils.cx(styles.bubble, styles.bubbleUser)} />
          </div>
          <div className={styles.row}>
            <div className={StyleUtils.cx(styles.bubble, isSide && styles.bubbleCompact)} />
          </div>
        </div>
      </div>

      <div className={styles.inputDock}>
        <div className={StyleUtils.cx(styles.inputDockInner, isSide && styles.inputDockInnerSide)}>
          {composer ?? (
            <div className={styles.composer}>
              <div className={styles.composerLine} />
              <div className={styles.composerControls}>
                <div className={styles.composerPill} />
                <div className={styles.composerButton} />
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  )
}

export { ChatConversationSkeleton }
