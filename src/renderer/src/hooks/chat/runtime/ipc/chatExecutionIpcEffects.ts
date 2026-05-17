import { rendererIpc } from '@/ipc'

type ProvideExecutionInputPayload = Parameters<typeof rendererIpc.chat.provideExecutionInput>[0]
type ResolveExecutionConfirmationPayload = Parameters<
  typeof rendererIpc.chat.resolveExecutionConfirmation
>[0]
type SendChatPayload = Parameters<typeof rendererIpc.chat.sendChat>[0]

export async function provideChatExecutionInput(
  payload: ProvideExecutionInputPayload
): Promise<void> {
  await rendererIpc.chat.provideExecutionInput(payload)
}

export async function sendChatExecutionRequest(payload: SendChatPayload): Promise<void> {
  await rendererIpc.chat.sendChat(payload)
}

export async function resolveChatExecutionConfirmation(
  payload: ResolveExecutionConfirmationPayload
): Promise<void> {
  await rendererIpc.chat.resolveExecutionConfirmation(payload)
}
