/**
 * 记忆后端能力的**用户可读投影**。
 *
 * 设置页曾经把窄端口动词表原样打给用户（「动词 capture · recall · inspect · erase」）。两个问题：
 * 一是 `erase` 让人合理认为「记忆可以删」，而没有任何路径能物理删除一条记忆；二是端口词汇
 * 是给后端作者看的，不是给用户看的。这里把动词翻成「这个记忆能为你做什么」，
 * 界面因此再也不需要认识 `capture` / `inspect` 这类词。
 *
 * 纯函数、无 React、无 i18n 实例：只回 i18n key，翻译在组件里做。
 */

/** 用户真正关心的能力档（顺序即展示顺序）。 */
type MemoryBackendCapabilityKey =
  | 'recall'
  | 'archive'
  | 'consolidate'
  | 'govern'

const CapabilityByVerb: Readonly<Record<string, MemoryBackendCapabilityKey>> = {
  recall: 'recall',
  archive: 'archive',
  dream: 'consolidate',
  govern: 'govern',
}

/** 展示顺序：先说日常能做什么，再说高级能力。 */
const CapabilityOrder: readonly MemoryBackendCapabilityKey[] = [
  'recall',
  'archive',
  'consolidate',
  'govern',
]

/**
 * 把后端动词表投影成用户可读的能力档。
 *
 * `capture` / `inspect` 刻意不投影：它们是任何记忆后端的入场券，说了等于没说
 * （「支持写入记忆」——不然它凭什么叫记忆）。只展示**会因后端而异**的那几档。
 */
export function describeMemoryBackendCapabilities(
  verbs: readonly string[]
): readonly MemoryBackendCapabilityKey[] {
  const present = new Set<MemoryBackendCapabilityKey>()
  for (const verb of verbs) {
    const capability = CapabilityByVerb[verb]
    if (capability) present.add(capability)
  }
  return CapabilityOrder.filter((capability) => present.has(capability))
}
