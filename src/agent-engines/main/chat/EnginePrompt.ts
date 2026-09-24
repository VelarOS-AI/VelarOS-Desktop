import type { ChatSendRequest } from '@velaros/ipc'
import { userFacingError } from '@shared/errors/UserFacingError'

/** 外部引擎只接收本轮用户输入。 */
export function extractEngineUserPrompt(payload: ChatSendRequest, signal: AbortSignal): string {
  signal.throwIfAborted()
  const latest = [...payload.messages].reverse().find((message) => message?.role === 'user')
  const prompt = (latest?.textBlocks ?? []).join('\n\n').trim()
  if (!prompt)
    throw userFacingError('VALIDATION', 'Engine request has no user text.', {
      key: 'errors.model.engineInputEmpty',
    })
  return prompt
}
