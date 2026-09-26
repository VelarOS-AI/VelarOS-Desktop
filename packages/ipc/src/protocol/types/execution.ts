import type { InteractionAnswer, InteractionBlock, InteractionKind } from './index'

export type ExecutionTaskStatus =
  | 'pending'
  | 'running'
  | 'awaiting_confirmation'
  | 'awaiting_input'
  | 'aborted'
  | 'completed'
  | 'failed'

export interface ExecutionProvideInputRequest {
  sessionId: string
  answer: string
}

/** 交互卡上的回答：按请求身份交回主进程，由它转成 Platform 这个请求认的值。 */
export interface ExecutionAnswerInteractionRequest {
  sessionId: string
  requestId: string
  answer: InteractionAnswer
}

export type ExecutionPendingInteractionKind = 'confirmation' | 'input'

export interface ExecutionHasPendingInteractionRequest {
  sessionId: string
  kind: ExecutionPendingInteractionKind
}

/**
 * 还在等回答的请求。一句话的提问从输入框回答；其余都等卡片上的回答，这里带上卡的种类和回答要用的选项、
 * 字段与危险命令的操作，给看不到界面的驱动用。
 */
export type ExecutionPendingInteractionSnapshot =
  | ({
      kind: 'confirmation'
      executionId: string
      confirmationId: string
      message: string
      cardKind: InteractionKind
    } & Pick<InteractionBlock, 'options' | 'multiple' | 'allowText' | 'fields' | 'operation'>)
  | {
      kind: 'input'
      executionId: string
      requestId: string
      question: string
    }

export interface ExecutionHasPendingInteractionResult {
  available: boolean
  interaction?: LooseOptional<ExecutionPendingInteractionSnapshot>
}

export interface ExecutionAbortSubAgentWorkerRequest {
  sessionId: string
  threadId: string
  reason?: LooseOptional<string>
}

export interface ExecutionRelaySubAgentGuidanceRequest {
  sessionId: string
  threadId: string
  message: string
}

