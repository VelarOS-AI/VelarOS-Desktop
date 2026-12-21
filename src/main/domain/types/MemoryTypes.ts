// 长期记忆的宿主归属与运行端口；可移植数据由 IPC 产品合同持有。
import type {
  MemoryInput,
  MemoryPage,
  MemoryPageRequest,
  MemoryProviderId,
  MemoryReadResult,
  MemoryRecord,
  MemoryReference,
  MemoryWriteReceipt,
} from '@velaros/ipc'

import type { MemoryScopeApi } from '@velaros-ai/velaros/memory'

export interface MemoryOwner {
  readonly kind: 'user' | 'person'
  readonly id: string
}

export interface MemoryWriteOptions {
  readonly reference?: MemoryReference
  readonly requestId?: string
}

/** 提供方只执行一次操作；故障跳过策略由绑定持有，不包含重试或切换。 */
export interface MemoryAdapter {
  readonly provider: MemoryProviderId
  readonly source: string
  recall(query: string, signal?: AbortSignal): Promise<readonly MemoryRecord[]>
  list(request?: MemoryPageRequest, signal?: AbortSignal): Promise<MemoryPage>
  remember(
    input: MemoryInput,
    signal?: AbortSignal,
    options?: MemoryWriteOptions
  ): Promise<MemoryWriteReceipt>
  remove(reference: MemoryReference, signal?: AbortSignal): Promise<MemoryWriteReceipt>
  status?(event: MemoryReference, signal?: AbortSignal): Promise<MemoryWriteReceipt>
}

/** 一个执行固定一个绑定；设置变化不会改变此对象使用的提供方或连接。 */
export interface MemoryBinding {
  /** 仅绑定当前身份的本机记忆，云端端口没有自动读写能力。 */
  readonly automatic?: MemoryScopeApi
  readonly provider: MemoryProviderId
  readonly source: string
  recall(query: string, signal?: AbortSignal): Promise<MemoryReadResult>
  list(request?: MemoryPageRequest, signal?: AbortSignal): Promise<MemoryReadResult>
  remember(
    input: MemoryInput,
    signal?: AbortSignal,
    options?: MemoryWriteOptions
  ): Promise<MemoryWriteReceipt>
  remove(reference: MemoryReference, signal?: AbortSignal): Promise<MemoryWriteReceipt>
  status?(event: MemoryReference, signal?: AbortSignal): Promise<MemoryWriteReceipt>
}

/** 固定设置后解析一个本机用户或已核验成员的执行绑定。 */
export type MemoryResolver = (personId: Nullable<string>) => Promise<MemoryBinding | undefined>
