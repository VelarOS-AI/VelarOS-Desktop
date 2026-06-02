import { createHash } from 'node:crypto'

import type { ModelMessage } from 'ai'

import type { ContextPayloadStore } from './ContextPayloadStore'
import { ToolResultCanonicalizer } from './ToolResultCanonicalizer'

export interface BuildToolPayloadRefsForProviderMessagesInput {
  sessionId: string
  messages: ModelMessage[]
  store: ContextPayloadStore
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

function readTextToolResult(part: unknown): Nullable<{
  toolCallId: string
  toolName: string
  serializedResult: string
}> {
  if (!isPlainRecord(part) || part.type !== 'tool-result') {
    return null
  }

  if (!isString(part.toolCallId) || !isString(part.toolName) || !isPlainRecord(part.output)) {
    return null
  }

  const outputType = part.output.type
  const outputValue = part.output.value
  if ((outputType !== 'text' && outputType !== 'error-text') || !isString(outputValue)) {
    return null
  }

  return {
    toolCallId: part.toolCallId,
    toolName: part.toolName,
    serializedResult: outputValue,
  }
}

export async function buildToolPayloadRefsForProviderMessages(
  input: BuildToolPayloadRefsForProviderMessagesInput
): Promise<Record<string, string>> {
  const sessionId = input.sessionId.trim()
  if (!sessionId) {
    return {}
  }

  const canonicalizer = new ToolResultCanonicalizer(input.store)
  const refs: Record<string, string> = {}
  const payloadRefByHash = new Map<string, string>()

  for (const message of input.messages) {
    if (message.role !== 'tool' || !Array.isArray(message.content)) {
      continue
    }

    for (const part of message.content) {
      const result = readTextToolResult(part)
      if (!result) {
        continue
      }

      const hash = sha256(result.serializedResult)
      const cachedPayloadRef = payloadRefByHash.get(hash)
      if (cachedPayloadRef) {
        refs[result.toolCallId] = cachedPayloadRef
        continue
      }

      const canonical = await canonicalizer.canonicalize({
        sessionId,
        toolCallId: result.toolCallId,
        toolName: result.toolName,
        serializedResult: result.serializedResult,
      })
      payloadRefByHash.set(canonical.hash, canonical.payloadRef)
      refs[result.toolCallId] = canonical.payloadRef
    }
  }

  return refs
}
