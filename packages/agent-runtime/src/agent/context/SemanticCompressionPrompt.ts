import type { ModelMessage } from 'ai'

import type { SemanticCompressionPayloadManifest } from './SemanticContextCompressor'

export interface BuildSemanticCompressionPromptInput {
  targetChars: number
  olderMessages: ModelMessage[]
  payloadManifests: SemanticCompressionPayloadManifest[]
}

export function buildSemanticCompressionPrompt(input: BuildSemanticCompressionPromptInput): string {
  const payloads = input.payloadManifests
    .map((manifest) => `- ${manifest.handleId}: ${manifest.summary}`)
    .join('\n')
  const olderMessages = JSON.stringify(input.olderMessages)

  return [
    'Compress the conversation context for a coding agent.',
    `Target summary size: <= ${input.targetChars} characters.`,
    'Return strict JSON only, with these string or string-array fields:',
    'summary, retainedHandles, droppedHandles, decisions, openTasks, verificationState, risks.',
    '',
    'Payload handles:',
    payloads || '(none)',
    '',
    'Older messages JSON:',
    olderMessages,
  ].join('\n')
}
