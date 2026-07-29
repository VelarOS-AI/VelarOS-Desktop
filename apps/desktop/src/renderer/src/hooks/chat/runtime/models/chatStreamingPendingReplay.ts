import type { ChatStreamConsumer, ChatStreamLogEntry } from '@velaros-ai/agent-runtime/chat-stream'

interface ReplayAcceptedPendingLogEntriesOptions {
  consumer: Pick<ChatStreamConsumer, 'drainPending'>
  finalizePendingStop: (sessionId: string) => void
  flushPendingTextDelta: (sessionId: string, immediate?: boolean) => void
  replayLogEntry: (sessionId: string, entry: ChatStreamLogEntry) => void
  sessionId: string
}

export function replayAcceptedPendingLogEntries({
  consumer,
  finalizePendingStop,
  flushPendingTextDelta,
  replayLogEntry,
  sessionId,
}: ReplayAcceptedPendingLogEntriesOptions): void {
  for (const entry of consumer.drainPending()) {
    replayLogEntry(sessionId, entry)
  }
  flushPendingTextDelta(sessionId, true)
  finalizePendingStop(sessionId)
}
