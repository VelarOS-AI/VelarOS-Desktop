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
