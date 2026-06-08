import type {
  MemoryListOptions,
  MemoryRecord,
  MemorySearchOptions,
  MemorySearchResult,
  MemoryUpsertInput,
} from '@velaros/core/types'

/** 工具访问记忆系统的最小 API。 */
export interface ToolMemoryApi {
  /** 新增或更新一条长期记忆。 */
  upsertMemory: (input: MemoryUpsertInput) => Promise<MemoryRecord>
  /** 按 id 读取单条记忆。 */
  getMemory: (id: string) => Promise<MemoryRecord>
  /** 按条件列出记忆记录。 */
  listMemories: (options?: MemoryListOptions) => Promise<MemoryRecord[]>
  /** 语义/文本搜索记忆，用于工具侧快速召回上下文。 */
  searchMemories: (query: string, options?: MemorySearchOptions) => Promise<MemorySearchResult[]>
  /** 归档或恢复一条记忆；模型侧只暴露归档，不暴露真删除。 */
  setMemoryArchived: (id: string, archived: boolean) => Promise<MemoryRecord>
}
