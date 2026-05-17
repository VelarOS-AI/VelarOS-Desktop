import { rendererIpc } from '@/ipc'

type ProvideExecutionInputPayload = Parameters<typeof rendererIpc.provideExecutionInput>[0]
type ResolveExecutionConfirmationPayload = Parameters<
  typeof rendererIpc.resolveExecutionConfirmation
>[0]
type SendChatPayload = Parameters<typeof rendererIpc.sendChat>[0]

export async function provideChatExecutionInput(
  payload: ProvideExecutionInputPayload
): Promise<void> {
  await rendererIpc.provideExecutionInput(payload)
}

export async function sendChatExecutionRequest(payload: SendChatPayload): Promise<void> {
  await rendererIpc.sendChat(payload)
}

export async function resolveChatExecutionConfirmation(
  payload: ResolveExecutionConfirmationPayload
): Promise<void> {
  await rendererIpc.resolveExecutionConfirmation(payload)
}
