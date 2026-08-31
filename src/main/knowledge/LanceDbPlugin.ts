import { pathToFileURL } from 'node:url'

import type * as LanceDb from '@lancedb/lancedb'
import { lanceDbPluginResolver } from '@main/storage/resources/HeavyResourcePluginResolvers'
import { AppError } from '@velaros-ai/core/error'

type LanceDbModule = typeof LanceDb

let loadedEntry: Nullable<string> = null
let loadedModule: Nullable<Promise<LanceDbModule>> = null

/** 只从已安装且已启用的 LanceDB 插件加载原生向量运行时。 */
export async function loadLanceDbPlugin(): Promise<LanceDbModule> {
  const runtime = lanceDbPluginResolver.resolve()
  if (!runtime) {
    loadedEntry = null
    loadedModule = null
    throw new AppError('UNAVAILABLE', 'LanceDB 向量插件尚未安装或未启用')
  }
  if (loadedModule && loadedEntry === runtime.moduleEntry) return loadedModule

  loadedEntry = runtime.moduleEntry
  loadedModule = import(pathToFileURL(runtime.moduleEntry).href) as Promise<LanceDbModule>
  return loadedModule
}
