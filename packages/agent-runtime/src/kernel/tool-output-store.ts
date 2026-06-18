import { AppError } from '@velaros/core/error'

import type {
  ContextPayloadRecord,
  ContextPayloadStore,
} from '../agent/context/ContextPayloadStore'
import { ToolResultCanonicalizer } from '../agent/context/ToolResultCanonicalizer'

export interface KernelToolOutputProjection {
  __kernelRef: 'tool-output'
  outputId: string
  payloadRef?: string
  hash?: string
  toolCallId: string
  toolName: string
  chars: number
  preview: string
  sameAsToolCallId?: string
  retrieval?: KernelToolOutputRetrievalHint
}

export interface KernelToolOutputRetrievalHint {
  tool: 'recall_context'
  args: {
    ref: string
    refKind: 'payload-ref'
    reason: string
  }
}

export interface KernelStoredToolOutput {
  outputId: string
  payloadRef?: string
  hash?: string
  sessionId: string
  toolCallId: string
  toolName: string
  output: unknown
  serialized: string
  chars: number
  createdAt: number
  sameAsToolCallId?: string
}

export interface ProjectKernelToolOutputInput {
  sessionId?: LooseOptional<string>
  toolCallId: string
  toolName: string
  output: unknown
}

export interface ProjectKernelToolOutputResult {
  output: unknown
  stored: Nullable<KernelStoredToolOutput>
}

export interface KernelToolOutputStore {
  project(
    input: ProjectKernelToolOutputInput
  ): ProjectKernelToolOutputResult | Promise<ProjectKernelToolOutputResult>
}

export interface InMemoryKernelToolOutputStoreOptions {
  projectionChars?: number
}

export interface ContextPayloadKernelToolOutputStoreOptions {
  projectionChars?: number
}

const DefaultProjectionChars = 12_000
const ProjectionTruncationMarker = '...'

function isHighSurrogate(codeUnit: number): boolean {
  return codeUnit >= 0xd800 && codeUnit <= 0xdbff
}

function isLowSurrogate(codeUnit: number): boolean {
  return codeUnit >= 0xdc00 && codeUnit <= 0xdfff
}

function normalizeProjectionChars(value: LooseOptional<number>): number {
  const candidate = value ?? DefaultProjectionChars
  if (!Number.isFinite(candidate)) return DefaultProjectionChars
  return Math.max(0, Math.floor(candidate))
}

function sliceHeadOnCharacterBoundary(text: string, maxChars: number): string {
  if (maxChars <= 0) return ''

  let end = Math.min(text.length, maxChars)
  if (
    end > 0 &&
    end < text.length &&
    isHighSurrogate(text.charCodeAt(end - 1)) &&
    isLowSurrogate(text.charCodeAt(end))
  ) {
    end -= 1
  }

  return text.slice(0, end)
}

function sliceTailOnCharacterBoundary(text: string, maxChars: number): string {
  if (maxChars <= 0) return ''

  let start = Math.max(0, text.length - maxChars)
  if (
    start > 0 &&
    start < text.length &&
    isLowSurrogate(text.charCodeAt(start)) &&
    isHighSurrogate(text.charCodeAt(start - 1))
  ) {
    start += 1
  }

  return text.slice(start)
}

function projectSerializedPreview(serialized: string, projectionChars: number): string {
  if (projectionChars <= 0) return ''
  if (serialized.length <= projectionChars) return serialized
  if (projectionChars <= ProjectionTruncationMarker.length) {
    return sliceHeadOnCharacterBoundary(serialized, projectionChars)
  }

  const available = projectionChars - ProjectionTruncationMarker.length
  const headChars = Math.ceil(available / 2)
  const tailChars = Math.floor(available / 2)
  return `${sliceHeadOnCharacterBoundary(
    serialized,
    headChars
  )}${ProjectionTruncationMarker}${sliceTailOnCharacterBoundary(serialized, tailChars)}`
}

function serializeOutput(output: unknown): string {
  if (isString(output)) return output

  try {
    return JSON.stringify(output)
  } catch (error) {
    return JSON.stringify({
      error: 'tool_output_serialization_failed',
      reason: AppError.getMessage(error),
    })
  }
}

function createPayloadRetrievalHint(payloadRef: string, toolName: string): KernelToolOutputRetrievalHint {
  return {
    tool: 'recall_context',
    args: {
      ref: payloadRef,
      refKind: 'payload-ref',
      reason: `need full ${toolName} tool output`,
    },
  }
}

export class InMemoryKernelToolOutputStore implements KernelToolOutputStore {
  private readonly outputs = new Map<string, KernelStoredToolOutput>()
  private readonly projectionChars: number
  private nextOutputId = 1

  public constructor(options: InMemoryKernelToolOutputStoreOptions = {}) {
    this.projectionChars = normalizeProjectionChars(options.projectionChars)
  }

  public project(input: ProjectKernelToolOutputInput): ProjectKernelToolOutputResult {
    const serialized = serializeOutput(input.output)
    if (serialized.length <= this.projectionChars)
      return {
        output: input.output,
        stored: null,
      }

    const outputId = `${input.sessionId?.trim() || 'session'}:tool-output:${this.nextOutputId}`
    this.nextOutputId += 1
    const stored: KernelStoredToolOutput = {
      outputId,
      sessionId: input.sessionId?.trim() || 'unknown-session',
      toolCallId: input.toolCallId,
      toolName: input.toolName,
      output: input.output,
      serialized,
      chars: serialized.length,
      createdAt: Date.now(),
    }
    this.outputs.set(outputId, stored)

    return {
      output: {
        __kernelRef: 'tool-output',
        outputId,
        toolCallId: input.toolCallId,
        toolName: input.toolName,
        chars: serialized.length,
        preview: projectSerializedPreview(serialized, this.projectionChars),
      } satisfies KernelToolOutputProjection,
      stored,
    }
  }

  public get(outputId: string): Nullable<KernelStoredToolOutput> {
    return toNullable(this.outputs.get(outputId))
  }

  public list(): KernelStoredToolOutput[] {
    return [...this.outputs.values()]
  }
}

export class ContextPayloadKernelToolOutputStore implements KernelToolOutputStore {
  private readonly canonicalizer: ToolResultCanonicalizer
  private readonly projectionChars: number

  public constructor(
    private readonly payloadStore: ContextPayloadStore,
    options: ContextPayloadKernelToolOutputStoreOptions = {}
  ) {
    this.projectionChars = normalizeProjectionChars(options.projectionChars)
    this.canonicalizer = new ToolResultCanonicalizer(this.payloadStore, {
      inlineBudgetChars: this.projectionChars,
    })
  }

  public async project(
    input: ProjectKernelToolOutputInput
  ): Promise<ProjectKernelToolOutputResult> {
    const serialized = serializeOutput(input.output)
    if (serialized.length <= this.projectionChars)
      return {
        output: input.output,
        stored: null,
      }

    const sessionId = input.sessionId?.trim() || 'unknown-session'
    const canonical = await this.canonicalizer.canonicalize({
      sessionId,
      toolCallId: input.toolCallId,
      toolName: input.toolName,
      serializedResult: serialized,
    })
    const stored = this.toStoredOutput({
      input,
      sessionId,
      serialized,
      record: canonical.record,
      sameAsToolCallId: canonical.visible.sameAsToolCallId,
    })

    const payloadRef = stored.payloadRef ?? stored.outputId
    const projection: KernelToolOutputProjection = {
      __kernelRef: 'tool-output',
      outputId: stored.outputId,
      payloadRef: stored.payloadRef,
      hash: stored.hash,
      toolCallId: input.toolCallId,
      toolName: input.toolName,
      chars: stored.chars,
      preview: projectSerializedPreview(serialized, this.projectionChars),
      retrieval: createPayloadRetrievalHint(payloadRef, input.toolName),
    }
    if (stored.sameAsToolCallId) {
      projection.sameAsToolCallId = stored.sameAsToolCallId
    }

    return {
      output: projection,
      stored,
    }
  }

  private toStoredOutput(input: {
    input: ProjectKernelToolOutputInput
    sessionId: string
    serialized: string
    record: ContextPayloadRecord
    sameAsToolCallId?: string
  }): KernelStoredToolOutput {
    const stored: KernelStoredToolOutput = {
      outputId: input.record.payloadRef,
      payloadRef: input.record.payloadRef,
      hash: input.record.hash,
      sessionId: input.sessionId,
      toolCallId: input.input.toolCallId,
      toolName: input.input.toolName,
      output: input.input.output,
      serialized: input.serialized,
      chars: input.record.chars,
      createdAt: input.record.createdAt,
    }
    if (input.sameAsToolCallId) {
      stored.sameAsToolCallId = input.sameAsToolCallId
    }
    return stored
  }
}
