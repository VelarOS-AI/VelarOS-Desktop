import type { MemoryRecord } from '@velaros/core/types'

import type { MessageKey } from '@/i18n'

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string

/** 预填到底部对话的用户指令（可见文本），由 memory-manager 结合图谱上下文执行。 */
export function buildGraphAiCurateDraft(
  memory: MemoryRecord,
  neighbors: MemoryRecord[],
  t: Translate
): string {
  if (neighbors.length >= 1) {
    const neighborLabels = neighbors
      .slice(0, 4)
      .map((item) => `「${item.title}」`)
      .join('、')
    return t('memoryPage.graphAiMergeDraft', {
      title: memory.title,
      neighbors: neighborLabels,
    })
  }

  return t('memoryPage.graphAiCurateDraft', { title: memory.title })
}
