/** 长期记忆设置和条目的可移植产品数据，不携带凭据或运行端口。 */
import type { MemoryType } from '@velaros-ai/velaros/memory/contracts'

export type MemoryProviderId = 'local' | 'mem0'

/** source 固定提供方、连接配置及记忆范围，避免旧请求作用于切换后的库。 */
export interface MemoryReference {
  /** 本地记录的内容版本，按页面看到的版本删除，远端仅使用提供方引用。 */
  readonly revision?: string
  readonly source: string
  readonly id: string
}

export interface MemoryRecord {
  readonly reference: MemoryReference
  readonly type: MemoryType
  readonly title: string
  readonly description: string
  readonly tags: readonly string[]
  readonly content: string
  readonly updatedAt: Nullable<string>
  readonly score?: number
}

interface MemoryOrigin {
  readonly teamId?: string
  readonly sessionId?: string
  readonly taskId?: string
}

export interface MemoryInput {
  readonly content: string
  readonly type?: MemoryType
  readonly title?: string
  readonly description?: string
  readonly tags?: readonly string[]
  readonly origin?: MemoryOrigin
}

export interface MemoryPageRequest {
  readonly page?: number
  readonly pageSize?: number
}

/** null 访问本机用户记忆，人员 ID 访问成员记忆。 */
export interface MemoryListRequest extends MemoryPageRequest {
  readonly personId: Nullable<string>
}

export interface MemoryRemoveRequest extends MemoryReference {
  readonly personId: Nullable<string>
}

export interface MemoryPage {
  readonly records: readonly MemoryRecord[]
  readonly total: number
  readonly nextPage: Nullable<number>
}

export interface MemoryWriteReceipt {
  readonly provider: MemoryProviderId
  readonly source: string
  readonly status: 'accepted' | 'processing' | 'completed' | 'failed' | 'unknown' | 'not-saved'
  readonly references: readonly MemoryReference[]
  readonly event?: MemoryReference
  readonly removed?: boolean
  readonly failureCode?: string
}

export interface MemoryReadResult {
  readonly provider: MemoryProviderId
  readonly source: string
  readonly status: 'completed' | 'skipped'
  readonly records: readonly MemoryRecord[]
  readonly total?: number
  readonly nextPage?: LooseOptional<number>
  readonly failureCode?: string
}
