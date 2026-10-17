import { rendererIpc } from '@/ipc'

type ProvideExecutionGuidancePayload = Parameters<
  typeof rendererIpc.chat.provideExecutionGuidance
>[0]
type AnswerInteractionPayload = Parameters<typeof rendererIpc.chat.answerInteraction>[0]
type SendChatPayload = Parameters<typeof rendererIpc.chat.sendChat>[0]

export async function provideChatExecutionGuidance(
  payload: ProvideExecutionGuidancePayload
): Promise<void> {
  await rendererIpc.chat.provideExecutionGuidance(payload)
}

export async function sendChatExecutionRequest(payload: SendChatPayload): Promise<void> {
  await rendererIpc.chat.sendChat(payload)
}

export async function answerChatInteraction(payload: AnswerInteractionPayload): Promise<void> {
  await rendererIpc.chat.answerInteraction(payload)
}
