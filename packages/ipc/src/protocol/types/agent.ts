export interface DebugModelMessage {
  role: string
  content: unknown
}

/** 执行模式（封闭集）：这一轮按什么姿态跑。固定顺序与归一化见 `constants/executionModes`。 */
export type ExecutionModeId = 'goal' | 'plan'

export interface StreamToolResultEffects {
  /** Capability-owned context invalidation signal. */
  contextInvalidated?: boolean
  /** Whether the capability changed an external resource. */
  resourceChanged?: boolean
  /** Opaque resource identity associated with the change. */
  changedResourceId?: string
  metadata?: Readonly<Record<string, unknown>>
}

export interface StreamToolResultModelImage {
  data: string
  mediaType: 'image/png' | 'image/jpeg'
}

/**
 * Provider-neutral content blocks that a tool result can expose directly to the next model turn.
 * Binary data is base64 encoded and kept outside the ordinary textual result so serialization and
 * context compaction never turn media bytes into JSON text.
 */
export type ToolResultModelContentPart =
  | { type: 'text'; text: string }
  | { type: 'image-data'; data: string; mediaType: string }
  | { type: 'file-data'; data: string; mediaType: string; filename?: string }

export interface StreamAssistantGeneratedFilePayload {
  id: string
  mediaType: string
  data: string
  size: number
  filename?: string
}

