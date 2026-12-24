import type { ExecutionPendingInteractionSnapshot } from '@velaros/ipc/protocol'
import type { ConversationSessionEvent } from '../../domain/types/ConversationTypes'

import { interactionView } from '@velaros-ai/host-runtime/ConversationInteractions'

type Interaction = Extract<ConversationSessionEvent, { type: 'interaction' }>['request']

/**
 * 还在等的请求交给界面对账与看不到界面的驱动：一句话的提问给问题；其余给卡的种类和回答要用的选项、字段
 * 与危险命令的操作。
 */
export function pendingSnapshot(request: Interaction): ExecutionPendingInteractionSnapshot {
  const view = interactionView(request.runId, request)
  if (view.kind === 'input')
    return {
      kind: 'input',
      executionId: request.runId,
      requestId: request.id,
      question: request.message,
    }
  const snapshot: Extract<ExecutionPendingInteractionSnapshot, { kind: 'confirmation' }> = {
    kind: 'confirmation',
    executionId: request.runId,
    confirmationId: request.id,
    message: view.message,
    cardKind: view.kind,
  }
  if (view.options) snapshot.options = view.options
  if (view.multiple) snapshot.multiple = true
  if (view.allowText) snapshot.allowText = true
  if (view.fields) snapshot.fields = view.fields
  if (view.operation) snapshot.operation = view.operation
  return snapshot
}
