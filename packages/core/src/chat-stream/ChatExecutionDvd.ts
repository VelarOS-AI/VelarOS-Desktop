import type {
  ChatStreamEvent,
  ExecutionResolveConfirmationRequest,
  SerializedMessage,
  UserActionCardResult,
} from '../types'

const ChatExecutionDvdSchemaVersion = 1

type ChatExecutionDvdInteraction =
  | {
      kind: 'confirmation'
      executionId: string
      approved: boolean
      rejectionMessage: Nullable<string>
      userActionCardResults: UserActionCardResult[]
    }
  | {
      kind: 'input'
      executionId: Nullable<string>
      answer: string
    }

type ChatExecutionDvdEntry =
  | {
      kind: 'delta'
      sequence: number
      timestamp: number
      text: string
    }
  | {
      kind: 'event'
      sequence: number
      timestamp: number
      event: ChatStreamEvent
    }
  | {
      kind: 'interaction'
      sequence: number
      timestamp: number
      interaction: ChatExecutionDvdInteraction
    }

interface ChatExecutionDvdMetadata {
  provider?: string
  model?: string
  developerContext?: string
}

interface ChatExecutionDvdRecording {
  schemaVersion: typeof ChatExecutionDvdSchemaVersion
  id: string
  sourceSessionId: string
  triggerMessageId: string
  createdAt: number
  startedAt: number
  finishedAt: Nullable<number>
  metadata: ChatExecutionDvdMetadata
  triggerMessage: Nullable<SerializedMessage>
  entries: ChatExecutionDvdEntry[]
}

interface ChatExecutionDvdRecorderOptions {
  sourceSessionId: string
  triggerMessageId: string
  triggerMessage?: LooseOptional<SerializedMessage>
  metadata?: ChatExecutionDvdMetadata
  now?: () => number
  id?: string
}

function createDvdId(now: number): string {
  return `dvd-${now.toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

function isDvdEntry(value: unknown): value is ChatExecutionDvdEntry {
  if (!isRecord(value) || !Number.isInteger(value.sequence) || !isFiniteNumber(value.timestamp)) {
    return false
  }

  switch (value.kind) {
    case 'delta':
      return isString(value.text)
    case 'event':
      return isRecord(value.event)
    case 'interaction':
      return isRecord(value.interaction) && isString(value.interaction.kind)
    default:
      return false
  }
}

function isChatExecutionDvdRecording(value: unknown): value is ChatExecutionDvdRecording {
  if (!isRecord(value)) {
    return false
  }

  return (
    value.schemaVersion === ChatExecutionDvdSchemaVersion &&
    isString(value.id) &&
    isString(value.sourceSessionId) &&
    isString(value.triggerMessageId) &&
    isFiniteNumber(value.createdAt) &&
    isFiniteNumber(value.startedAt) &&
    (isNull(value.finishedAt) || isFiniteNumber(value.finishedAt)) &&
    isRecord(value.metadata) &&
    (isNull(value.triggerMessage) || isRecord(value.triggerMessage)) &&
    isArray(value.entries) &&
    value.entries.every(isDvdEntry)
  )
}

class ChatExecutionDvdRecorder {
  private readonly id: string
  private readonly sourceSessionId: string
  private readonly triggerMessageId: string
  private readonly createdAt: number
  private readonly startedAt: number
  private readonly metadata: ChatExecutionDvdMetadata
  private readonly triggerMessage: Nullable<SerializedMessage>
  private readonly now: () => number
  private entries: ChatExecutionDvdEntry[] = []
  private sequence = 0
  private finishedAt: Nullable<number> = null

  constructor(options: ChatExecutionDvdRecorderOptions) {
    this.now = options.now ?? Date.now
    this.createdAt = this.now()
    this.startedAt = this.createdAt
    this.id = options.id ?? createDvdId(this.createdAt)
    this.sourceSessionId = options.sourceSessionId
    this.triggerMessageId = options.triggerMessageId
    this.triggerMessage = toNullable(options.triggerMessage)
    this.metadata = options.metadata ?? {}
  }

  public appendDelta(text: string): void {
    this.entries.push({
      kind: 'delta',
      sequence: this.nextSequence(),
      timestamp: this.now(),
      text,
    })
  }

  public appendEvent(event: ChatStreamEvent): void {
    this.entries.push({
      kind: 'event',
      sequence: this.nextSequence(),
      timestamp: this.now(),
      event,
    })
  }

  public appendInteraction(interaction: ChatExecutionDvdInteraction): void {
    this.entries.push({
      kind: 'interaction',
      sequence: this.nextSequence(),
      timestamp: this.now(),
      interaction,
    })
  }

  public appendConfirmationInteraction(
    request: ExecutionResolveConfirmationRequest,
    executionId: string
  ): void {
    this.appendInteraction({
      kind: 'confirmation',
      executionId,
      approved: request.approved,
      rejectionMessage: request.rejectionMessage?.trim() || null,
      userActionCardResults: request.userActionCardResults ?? [],
    })
  }

  public finalize(): ChatExecutionDvdRecording {
    if (!this.finishedAt) {
      this.finishedAt = this.now()
    }

    return {
      schemaVersion: ChatExecutionDvdSchemaVersion,
      id: this.id,
      sourceSessionId: this.sourceSessionId,
      triggerMessageId: this.triggerMessageId,
      createdAt: this.createdAt,
      startedAt: this.startedAt,
      finishedAt: this.finishedAt,
      metadata: this.metadata,
      triggerMessage: this.triggerMessage,
      entries: [...this.entries],
    }
  }

  private nextSequence(): number {
    this.sequence += 1
    return this.sequence
  }
}

export { ChatExecutionDvdRecorder, ChatExecutionDvdSchemaVersion, isChatExecutionDvdRecording }
export type {
  ChatExecutionDvdEntry,
  ChatExecutionDvdInteraction,
  ChatExecutionDvdMetadata,
  ChatExecutionDvdRecorderOptions,
  ChatExecutionDvdRecording,
}
