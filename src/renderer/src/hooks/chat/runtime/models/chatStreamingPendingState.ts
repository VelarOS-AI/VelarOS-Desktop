import type { PendingStreamSessionState } from '@/hooks/chat/runtime/models/chatStreamingStore'

export const STREAM_TYPING_INTERVAL_MS = 10
export const STREAM_TEXT_TAIL_SEED_LENGTH = 512

export function createPendingStreamSessionState(
  emittedTextTail = ''
): PendingStreamSessionState {
  return {
    pendingTextDelta: '',
    pendingMarkdownBlock: null,
    emittedTextTail,
    pendingDonePayload: null,
    pendingStreamEnd: false,
    textFlushFrame: null,
  }
}
