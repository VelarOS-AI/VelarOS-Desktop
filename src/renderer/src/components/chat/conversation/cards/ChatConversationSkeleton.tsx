import type { ReactElement } from 'react'
import { useEffect, useRef } from 'react'
import { StyleUtils } from '@/utils/style/style.utils'
import type { ChatSessionSkeletonEntry } from '@/hooks/chat/state/session/chatSkeletonCache'
import styles from '@/styles/components/chat/conversation/cards/ChatConversationSkeleton.module.css'

interface ChatConversationSkeletonProps {
  variant?: 'default' | 'side'
  /** 从骨架缓存读取的消息列表；传入时渲染动态气泡，不传时渲染固定占位 */
  skeletonEntry?: ChatSessionSkeletonEntry | null
  composer?: ReactElement | null
}

/** 根据文本预览估算气泡最小高度（px）。 */
function estimateBubbleHeight(textPreview: string, toolCallCount: number): number {
  if (!textPreview && toolCallCount === 0) return 56
  // 每 ~60 字符约一行，行高 24px，基础内边距 28px
  const lines = Math.max(1, Math.ceil(textPreview.length / 60))
  const toolRows = toolCallCount * 36
  return Math.min(28 + lines * 24 + toolRows, 320)
}

/**
 * 静态固定骨架：三气泡占位，用于没有缓存时兜底。
 */
function StaticSkeleton({ variant }: { variant: 'default' | 'side' }): ReactElement {
  const isSide = variant === 'side'
  return (
    <div className={styles.messageList}>
      <div className={StyleUtils.cx(styles.messageListInner, isSide && styles.messageListInnerSide)}>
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
  )
}

/**
 * 动态骨架：根据骨架缓存渲染与真实消息等高的气泡列表，挂载后自动滚到底部。
 */
function DynamicSkeleton({
  entry,
  variant,
}: {
  entry: ChatSessionSkeletonEntry
  variant: 'default' | 'side'
}): ReactElement {
  const isSide = variant === 'side'
  const listRef = useRef<HTMLDivElement>(null)

  // 挂载后立即滚到底部，让用户看到最新消息区域
  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight
    }
  }, [])

  return (
    <div ref={listRef} className={styles.messageList}>
      <div className={StyleUtils.cx(styles.messageListInner, isSide && styles.messageListInnerSide)}>
        {entry.messages.map((msg) => {
          const isUser = msg.role === 'user'
          const height = estimateBubbleHeight(msg.textPreview, msg.toolCallCount)
          return (
            <div key={msg.id} className={styles.messageGroup}>
              {/* thinking 折叠标记：独立行，出现在气泡上方 */}
              {msg.hasThinking && !isUser && (
                <div className={styles.row}>
                  <div className={styles.thinkingMarker} />
                </div>
              )}
              <div className={StyleUtils.cx(styles.row, isUser && styles.rowUser)}>
                <div
                  className={StyleUtils.cx(
                    styles.bubble,
                    isUser ? styles.bubbleUser : (isSide && styles.bubbleCompact),
                    styles.bubbleDynamic
                  )}
                  style={{ minHeight: height }}
                />
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

function ChatConversationSkeleton({
  variant = 'default',
  skeletonEntry,
  composer,
}: ChatConversationSkeletonProps): ReactElement {
  const isSide = variant === 'side'
  const hasDynamicData = skeletonEntry && skeletonEntry.messages.length > 0

  return (
    <section className={styles.root} aria-busy="true" aria-label="Loading conversation">
      {hasDynamicData ? (
        <DynamicSkeleton entry={skeletonEntry} variant={variant} />
      ) : (
        <StaticSkeleton variant={variant} />
      )}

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
