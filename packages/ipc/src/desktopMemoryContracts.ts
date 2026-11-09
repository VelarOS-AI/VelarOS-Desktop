/** 长期记忆设置和人员记忆的可移植产品数据，不携带凭据或运行端口。 */
import type { MemoryType } from '@velaros-ai/velaros/memory/contracts'

export type PersonMemoryProviderId = 'local' | 'mem0'

/** source 固定提供方、连接配置及人员，避免旧请求作用于切换后的库。 */
export interface PersonMemoryReference {
  readonly source: string
  readonly id: string
}

export interface PersonMemoryRecord {
  readonly reference: PersonMemoryReference
  readonly type: MemoryType
  readonly title: string
  readonly description: string
  readonly tags: readonly string[]
  readonly content: string
  readonly updatedAt: Nullable<string>
  readonly score?: number
}

interface PersonMemoryOrigin {
  readonly teamId?: string
  readonly sessionId?: string
  readonly taskId?: string
}

export interface PersonMemoryInput {
  readonly content: string
  readonly type?: MemoryType
  readonly title?: string
  readonly description?: string
  readonly tags?: readonly string[]
  readonly origin?: PersonMemoryOrigin
}

export interface PersonMemoryCaptureInput {
  readonly messages: ReadonlyArray<{
    readonly role: 'user' | 'assistant'
    readonly content: string
  }>
  readonly origin?: PersonMemoryOrigin
}

export interface PersonMemoryPageRequest {
  readonly page?: number
  readonly pageSize?: number
}

export interface PersonMemoryListRequest extends PersonMemoryPageRequest {
  readonly personId: string
}

export interface PersonMemoryRemoveRequest extends PersonMemoryReference {
  readonly personId: string
}

export interface PersonMemoryPage {
  readonly records: readonly PersonMemoryRecord[]
  readonly total: number
  readonly nextPage: Nullable<number>
}

export interface PersonMemoryWriteReceipt {
  readonly provider: PersonMemoryProviderId
  readonly source: string
  readonly status: 'accepted' | 'processing' | 'completed' | 'failed' | 'unknown' | 'not-saved'
  readonly references: readonly PersonMemoryReference[]
  readonly event?: PersonMemoryReference
  readonly removed?: boolean
  readonly failureCode?: string
}

export interface PersonMemoryReadResult {
  readonly provider: PersonMemoryProviderId
  readonly source: string
  readonly status: 'completed' | 'skipped'
  readonly records: readonly PersonMemoryRecord[]
  readonly total?: number
  readonly nextPage?: LooseOptional<number>
  readonly failureCode?: string
}
