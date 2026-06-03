import { createHash } from 'node:crypto'

import {
  type ContextPayloadRecord,
  type ContextPayloadStore,
  createContextPayloadRef,
} from './ContextPayloadStore'

export interface CanonicalizeToolResultInput {
  sessionId: string
  toolCallId: string
  toolName: string
  serializedResult: string
}

export interface CanonicalToolResultVisibleReference {
  type: 'tool-payload-ref'
  toolCallId: string
  toolName: string
  payloadRef: string
  hash: string
  chars: number
  sameAsToolCallId?: string
}

export interface CanonicalToolResult {
  action: 'inline' | 'reference' | 'dedupe-reference'
  hash: string
  payloadRef: string
  record: ContextPayloadRecord
  visible: CanonicalToolResultVisibleReference
}

export interface ToolResultCanonicalizerOptions {
  inlineBudgetChars?: number
}

const DefaultInlineBudgetChars = 8_000

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

export class ToolResultCanonicalizer {
  private readonly inlineBudgetChars: number

  public constructor(
    private readonly store: ContextPayloadStore,
    options: ToolResultCanonicalizerOptions = {},
  ) {
    this.inlineBudgetChars = Math.max(0, Math.floor(options.inlineBudgetChars ?? DefaultInlineBudgetChars))
  }

  public async canonicalize(input: CanonicalizeToolResultInput): Promise<CanonicalToolResult> {
    const hash = sha256(input.serializedResult)
    const existing = await this.store.findByHash(input.sessionId, hash)

    if (existing) {
      return this.toResult(input, existing, 'dedupe-reference', existing.toolCallId)
    }

    const record = await this.store.put({
      sessionId: input.sessionId,
      hash,
      payloadRef: createContextPayloadRef(input.sessionId, hash),
      toolCallId: input.toolCallId,
      toolName: input.toolName,
      serializedResult: input.serializedResult,
      chars: input.serializedResult.length,
      createdAt: Date.now(),
    })
    const action = input.serializedResult.length > this.inlineBudgetChars ? 'reference' : 'inline'

    return this.toResult(input, record, action)
  }

  private toResult(
    input: CanonicalizeToolResultInput,
    record: ContextPayloadRecord,
    action: CanonicalToolResult['action'],
    sameAsToolCallId?: string,
  ): CanonicalToolResult {
    return {
      action,
      hash: record.hash,
      payloadRef: record.payloadRef,
      record,
      visible: {
        type: 'tool-payload-ref',
        toolCallId: input.toolCallId,
        toolName: input.toolName,
        payloadRef: record.payloadRef,
        hash: record.hash,
        chars: record.chars,
        sameAsToolCallId,
      },
    }
  }
}
