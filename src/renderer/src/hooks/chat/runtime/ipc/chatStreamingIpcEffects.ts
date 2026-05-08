export function abortChatStream(sessionId: string): void {
  void window.api.abortChat(sessionId)
}
