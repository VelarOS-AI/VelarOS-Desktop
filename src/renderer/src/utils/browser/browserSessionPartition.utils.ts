const ChatSessionWebviewPartitionPrefix = 'persist:velaros-chat-session-'
const FallbackChatSessionPartitionSuffix = 'session'

export function createChatSessionWebviewPartition(sessionId: string): string {
  const normalizedSessionId = sessionId
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')

  return `${ChatSessionWebviewPartitionPrefix}${
    normalizedSessionId || FallbackChatSessionPartitionSuffix
  }`
}
