type PersistChatSessionWorkspacePayloadsPayload = Parameters<
  typeof window.api.persistChatSessionWorkspacePayloads
>[0]

export function persistChatSessionWorkspacePayloads(
  payload: PersistChatSessionWorkspacePayloadsPayload
): void {
  void window.api.persistChatSessionWorkspacePayloads(payload)
}
