import { MemoryKinds } from '@velaros/core/constants/storage'
import type { MemoryRecord } from '@velaros/core/types'

/** 图谱聚类与 MemoryKinds 一一对应；展示名与图例一致。 */
export type MemoryGraphCategory = 'project' | 'about' | 'task' | 'session'

export function resolveMemoryGraphCategory(memory: MemoryRecord): MemoryGraphCategory {
  switch (memory.kind) {
    case MemoryKinds.USER:
    case MemoryKinds.FEEDBACK:
    case MemoryKinds.REFERENCE:
      return 'about'
    case MemoryKinds.PROJECT:
      return 'project'
    case MemoryKinds.TASK:
      return 'task'
    case MemoryKinds.SESSION:
      return 'session'
    default:
      return 'session'
  }
}

export function memoryGraphCategoryLabel(category: MemoryGraphCategory): string {
  switch (category) {
    case 'project':
      return '项目'
    case 'about':
      return '关于我'
    case 'task':
      return '任务'
    case 'session':
      return '会话'
    default:
      return category
  }
}
