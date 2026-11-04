import { isArray, isBoolean, isEmpty, isPlainObject, isString } from '@velaros-ai/velaros/core'

export const ConversationTransactionChangesNotice = 'conversation-transaction-changes'

/** 单次事务事实，与工作区快照和跨事务净差异分开。 */
export interface ConversationTransactionChange {
  root: string
  transactionId: string
  lifecycle: 'applied' | 'rolled_back'
  changedFiles: readonly string[]
  omittedFiles: number
  diff: string
  patchOmitted: boolean
}

interface ConversationTransactionProjection extends ConversationTransactionChange {
  runId: string
}

export function isConversationTransactionChange(
  value: unknown
): value is ConversationTransactionChange {
  return (
    isPlainObject(value) &&
    isString(value.root) &&
    !isEmpty(value.root) &&
    value.root.length <= 4096 &&
    isString(value.transactionId) &&
    !isEmpty(value.transactionId) &&
    value.transactionId.length <= 256 &&
    (value.lifecycle === 'applied' || value.lifecycle === 'rolled_back') &&
    isArray(value.changedFiles) &&
    value.changedFiles.length <= 1000 &&
    value.changedFiles.every((path) => isString(path) && path.length <= 4096) &&
    Number.isSafeInteger(value.omittedFiles) &&
    (value.omittedFiles as number) >= 0 &&
    isString(value.diff) &&
    value.diff.length <= 65536 &&
    isBoolean(value.patchOmitted)
  )
}

export function isConversationTransactionProjection(
  value: unknown
): value is ConversationTransactionProjection {
  return (
    isPlainObject(value) &&
    isString(value.runId) &&
    !isEmpty(value.runId) &&
    isConversationTransactionChange(value)
  )
}

export function transactionChangeKey(value: ConversationTransactionChange): string {
  return JSON.stringify([value.root, value.transactionId, value.lifecycle])
}
