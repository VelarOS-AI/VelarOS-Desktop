import { isObject } from '@velaros-ai/core'

export type PetRealtimeVoiceErrorCode = 'microphone-permission-denied' | 'failed'

/** 把浏览器麦克风拒绝与厂商/网络失败分开，避免把底层英文错误直接展示给用户。 */
export function classifyPetRealtimeVoiceError(error: unknown): PetRealtimeVoiceErrorCode {
  if (!error || !isObject(error) ) return 'failed'

  const name = Reflect.get(error, 'name')
  return name === 'NotAllowedError' || name === 'SecurityError'
    ? 'microphone-permission-denied'
    : 'failed'
}
