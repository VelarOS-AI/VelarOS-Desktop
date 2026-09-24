/**
 * 长期记忆设置页的请求形状。作用域概况与条目就是 Platform 记忆库的数据
 * （`@velaros-ai/velaros/memory/contracts` 的 `MemoryScopeSummary`、`MemoryEntry`）。
 */

/** 针对一个作用域：作用域字符串原样，取自作用域列表。 */
export interface MemoryScopeRequest {
  scope: string
}

/** 针对作用域里的一条记忆。 */
export interface MemoryEntryRequest extends MemoryScopeRequest {
  id: string
}
