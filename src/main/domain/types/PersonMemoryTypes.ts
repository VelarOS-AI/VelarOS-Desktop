// 人员记忆的宿主归属与运行端口；可移植数据由 IPC 产品合同持有。
import type {
  PersonMemoryCaptureInput,
  PersonMemoryInput,
  PersonMemoryPage,
  PersonMemoryPageRequest,
  PersonMemoryProviderId,
  PersonMemoryReadResult,
  PersonMemoryRecord,
  PersonMemoryReference,
  PersonMemoryWriteReceipt,
} from '@velaros/ipc'

export interface PersonMemoryOwner {
  readonly accountId: string
  readonly personId: string
}

/** 提供方只执行一次操作；故障跳过策略由绑定持有，不包含重试或切换。 */
export interface PersonMemoryAdapter {
  readonly provider: PersonMemoryProviderId
  readonly source: string
  recall(query: string, signal?: AbortSignal): Promise<readonly PersonMemoryRecord[]>
  list(request?: PersonMemoryPageRequest, signal?: AbortSignal): Promise<PersonMemoryPage>
  remember(input: PersonMemoryInput, signal?: AbortSignal): Promise<PersonMemoryWriteReceipt>
  remove(reference: PersonMemoryReference, signal?: AbortSignal): Promise<PersonMemoryWriteReceipt>
  capture?(input: PersonMemoryCaptureInput, signal?: AbortSignal): Promise<PersonMemoryWriteReceipt>
  status?(event: PersonMemoryReference, signal?: AbortSignal): Promise<PersonMemoryWriteReceipt>
}

/** 一个执行固定一个绑定；设置变化不会改变此对象使用的提供方或连接。 */
export interface PersonMemoryBinding {
  readonly provider: PersonMemoryProviderId
  readonly source: string
  recall(query: string, signal?: AbortSignal): Promise<PersonMemoryReadResult>
  list(request?: PersonMemoryPageRequest, signal?: AbortSignal): Promise<PersonMemoryReadResult>
  remember(input: PersonMemoryInput, signal?: AbortSignal): Promise<PersonMemoryWriteReceipt>
  remove(reference: PersonMemoryReference, signal?: AbortSignal): Promise<PersonMemoryWriteReceipt>
  capture?(input: PersonMemoryCaptureInput, signal?: AbortSignal): Promise<PersonMemoryWriteReceipt>
  status?(event: PersonMemoryReference, signal?: AbortSignal): Promise<PersonMemoryWriteReceipt>
}
