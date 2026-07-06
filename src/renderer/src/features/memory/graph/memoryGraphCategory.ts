import { MemoryKinds } from '@velaros/core/constants/storage'
import type { MemoryRecord } from '@velaros/core/types'

/** 图谱聚类按语义类型 type 划分；展示名与图例一致。 */
export type MemoryGraphCategory = 'fact' | 'about' | 'procedure'

export function resolveMemoryGraphCategory(memory: MemoryRecord): MemoryGraphCategory {
  switch (memory.kind) {
    case MemoryKinds.PREFERENCE:
    case MemoryKinds.FEEDBACK:
    case MemoryKinds.REFERENCE:
      return 'about'
    case MemoryKinds.PROCEDURE:
      return 'procedure'
    case MemoryKinds.FACT:
      return 'fact'
    default:
      return 'fact'
  }
}

export function memoryGraphCategoryLabel(category: MemoryGraphCategory): string {
  switch (category) {
    case 'fact':
      return '事实'
    case 'about':
      return '关于我'
    case 'procedure':
      return '流程'
    default:
      return category
  }
}
