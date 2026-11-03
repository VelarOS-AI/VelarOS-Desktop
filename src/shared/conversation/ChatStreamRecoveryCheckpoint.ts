import { isArray, isObject } from '@velaros-ai/velaros/core'

/** 与同一份会话快照保存的实际投影位置；received/入队序号不能用作这个确认。 */
export interface ChatStreamRecoveryCheckpoint {
  version: 1
  sequence: number
  appliedSequences: number[]
  partialText: Array<{ sequence: number; offset: number }>
}

export function readChatStreamRecoveryCheckpoint(value: unknown): ChatStreamRecoveryCheckpoint {
  const empty: ChatStreamRecoveryCheckpoint = {
    version: 1,
    sequence: 0,
    appliedSequences: [],
    partialText: [],
  }
  if (!value || !isObject(value)) return empty
  const record = value as Partial<ChatStreamRecoveryCheckpoint>
  if (record.version !== 1 || !Number.isSafeInteger(record.sequence) || (record.sequence ?? -1) < 0)
    return empty
  return {
    version: 1,
    sequence: record.sequence!,
    appliedSequences: (isArray(record.appliedSequences) ? record.appliedSequences : []).filter(
      (sequence) => Number.isSafeInteger(sequence) && sequence > record.sequence!
    ),
    partialText: (isArray(record.partialText) ? record.partialText : []).filter(
      (entry) =>
        entry &&
        isObject(entry) &&
        Number.isSafeInteger(entry.sequence) &&
        entry.sequence > record.sequence! &&
        Number.isSafeInteger(entry.offset) &&
        entry.offset >= 0
    ),
  }
}
