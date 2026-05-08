type ProvideExecutionInputPayload = Parameters<typeof window.api.provideExecutionInput>[0]
type ResolveExecutionConfirmationPayload = Parameters<
  typeof window.api.resolveExecutionConfirmation
>[0]
type SendChatPayload = Parameters<typeof window.api.sendChat>[0]

export async function provideChatExecutionInput(
  payload: ProvideExecutionInputPayload
): Promise<void> {
  await window.api.provideExecutionInput(payload)
}

export async function sendChatExecutionRequest(payload: SendChatPayload): Promise<void> {
  await window.api.sendChat(payload)
}

export async function resolveChatExecutionConfirmation(
  payload: ResolveExecutionConfirmationPayload
): Promise<void> {
  await window.api.resolveExecutionConfirmation(payload)
}
