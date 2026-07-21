/**
 * JSON-safe mirror of the AI SDK LanguageModelV3 boundary used by webpage providers.
 * AbortSignal, URL, Uint8Array, Date and ReadableStream stay on the host side and are
 * converted by the provider script before crossing the extension WebSocket.
 */

export const WebRemoteModelProtocolVersion = 1 as const

export interface WebRemoteModelFileData {
  kind: 'base64' | 'url'
  value: string
}

export type WebRemoteModelPromptPart =
  | { type: 'text'; text: string }
  | { type: 'reasoning'; text: string }
  | {
      type: 'file'
      filename?: string
      mediaType: string
      data: WebRemoteModelFileData
    }
  | {
      type: 'tool-call'
      toolCallId: string
      toolName: string
      input: unknown
      providerExecuted?: boolean
    }
  | {
      type: 'tool-result'
      toolCallId: string
      toolName: string
      output: unknown
    }
  | {
      type: 'tool-approval-response'
      approvalId: string
      approved: boolean
      reason?: string
    }

export type WebRemoteModelPromptMessage =
  | { role: 'system'; content: string }
  | {
      role: 'user' | 'assistant' | 'tool'
      content: WebRemoteModelPromptPart[]
    }

export interface WebRemoteModelFunctionTool {
  type: 'function'
  name: string
  description?: string
  inputSchema: unknown
  inputExamples?: Array<{ input: unknown }>
  strict?: boolean
}

export interface WebRemoteModelProviderTool {
  type: 'provider'
  id: string
  name: string
  args: Record<string, unknown>
}

export type WebRemoteModelTool = WebRemoteModelFunctionTool | WebRemoteModelProviderTool

export type WebRemoteModelToolChoice =
  | { type: 'auto' | 'none' | 'required' }
  | { type: 'tool'; toolName: string }

export type WebRemoteModelResponseFormat =
  | { type: 'text' }
  | { type: 'json'; schema?: unknown; name?: string; description?: string }

export interface WebRemoteModelRequest {
  protocolVersion: typeof WebRemoteModelProtocolVersion
  requestId: string
  sessionId?: string
  /** 由 Desktop 绑定层补充；重新配对后强制建立新的远端上下文根。 */
  remoteContextKey?: string
  modelId: string
  mode: 'stream' | 'generate'
  contextDigest: string
  prompt: WebRemoteModelPromptMessage[]
  tools?: WebRemoteModelTool[]
  toolChoice?: WebRemoteModelToolChoice
  responseFormat?: WebRemoteModelResponseFormat
  settings?: {
    maxOutputTokens?: number
    temperature?: number
    stopSequences?: string[]
    topP?: number
    topK?: number
    presencePenalty?: number
    frequencyPenalty?: number
    seed?: number
  }
  providerOptions?: Record<string, unknown>
}

export interface WebRemoteModelUsage {
  inputTokens?: {
    total?: number
    noCache?: number
    cacheRead?: number
    cacheWrite?: number
  }
  outputTokens?: {
    total?: number
    text?: number
    reasoning?: number
  }
  raw?: Record<string, unknown>
}

export type WebRemoteModelStreamPart =
  | { type: 'stream-start'; warnings?: unknown[] }
  | { type: 'response-metadata'; id?: string; timestamp?: number | string; modelId?: string }
  | { type: 'text-start'; id: string; providerMetadata?: Record<string, unknown> }
  | {
      type: 'text-delta'
      id: string
      delta: string
      providerMetadata?: Record<string, unknown>
    }
  | { type: 'text-end'; id: string; providerMetadata?: Record<string, unknown> }
  | { type: 'reasoning-start'; id: string; providerMetadata?: Record<string, unknown> }
  | {
      type: 'reasoning-delta'
      id: string
      delta: string
      providerMetadata?: Record<string, unknown>
    }
  | { type: 'reasoning-end'; id: string; providerMetadata?: Record<string, unknown> }
  | {
      type: 'tool-call'
      toolCallId: string
      toolName: string
      input: string
      providerExecuted?: boolean
      dynamic?: boolean
      providerMetadata?: Record<string, unknown>
    }
  | {
      type: 'finish'
      usage?: WebRemoteModelUsage
      finishReason: {
        unified: 'stop' | 'length' | 'content-filter' | 'tool-calls' | 'error' | 'other'
        raw?: string
      }
      providerMetadata?: Record<string, unknown>
    }
  | { type: 'error'; error: unknown }

export type WebRemoteModelHostEvent =
  | {
      type: 'stream-part'
      requestId: string
      part: WebRemoteModelStreamPart
    }
  | { type: 'cancelled'; requestId: string }
  | { type: 'error'; requestId: string; error: string }
