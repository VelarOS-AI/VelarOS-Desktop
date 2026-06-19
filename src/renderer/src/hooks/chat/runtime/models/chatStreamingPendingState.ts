import type { PendingStreamSessionState } from '@hooks/chat/runtime/models/chatStreamingStore'
import { createHtmlArtifactProtocolStreamState } from '@hooks/chat/state/stream/chatHtmlArtifactProtocolState'

export const STREAM_TYPING_INTERVAL_MS = 10
export const STREAM_TEXT_TAIL_SEED_LENGTH = 512

export function createPendingStreamSessionState(
  emittedTextTail = ''
): PendingStreamSessionState {
  return {
    pendingTextDelta: '',
    pendingMarkdownBlock: null,
    emittedTextTail,
    htmlArtifactProtocolState: createHtmlArtifactProtocolStreamState(),
    htmlArtifactProtocolEnabled: false,
    pendingDonePayload: null,
    pendingStreamEnd: false,
    textFlushFrame: null,
  }
}

export function setPendingHtmlArtifactProtocolEnabled(
  pending: PendingStreamSessionState,
  enabled: boolean
): void {
  pending.htmlArtifactProtocolEnabled = enabled
  pending.htmlArtifactProtocolState.enabled = enabled
}
