import { databaseManager } from '../../../main/platform/bootstrap/assembly/SharedResources'
import {
  createMemoryRuntime as createMemoryPackageRuntime,
  type MemoryRuntime,
} from '@velaros-ai/memory'

/**
 * 创建记忆 runtime。
 *
 * 记忆运行时只暴露统一 MemoryTreeDomain：写入先进入 Evidence，再由 Dream 投影为
 * Concept / Episode / Claim / Relation 与版本化树。记忆树本体只需宿主打开的共享 SQLite
 * 连接解析器——embedding / http / 存储路径是 knowledge 侧依赖，不在此层构造。
 */
function createMemoryRuntime(): MemoryRuntime {
  return createMemoryPackageRuntime({
    databaseProvider: () => databaseManager.getInstance(),
  })
}

export { createMemoryRuntime }
