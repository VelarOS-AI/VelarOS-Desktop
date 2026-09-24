import type { ChatMessagePaging } from '../../runtime/models/chatTypes'

/**
 * 把「内存中 messages 的下标」换算成全量历史里的绝对下标。
 *
 * 长会话重启后 `messages` 只是磁盘全量的**尾窗**（`messagePaging.loadedFromIndex > 0`）。凡是要和全量
 * 历史比较、或要写回总长的下标，都必须先过这里：直接拿尾窗里的相对下标去比，会让回溯后磁盘上被删掉的
 * 消息在重启或翻页时复活。
 */
export function resolveAbsoluteMessageIndex(
  paging: LooseOptional<ChatMessagePaging>,
  relativeIndex: number
): number {
  return Math.max(0, paging?.loadedFromIndex ?? 0) + relativeIndex
}
