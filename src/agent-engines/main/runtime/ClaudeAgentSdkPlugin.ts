import { pathToFileURL } from 'node:url'

import type * as ClaudeAgentSdk from '@anthropic-ai/claude-agent-sdk'
import { claudeAgentPluginResolver } from '@main/storage/resources/HeavyResourcePluginResolvers'
import { AppError } from '@velaros-ai/core/error'

export type ClaudeAgentSdkModule = typeof ClaudeAgentSdk

let loadedEntry: Nullable<string> = null
let loadedModule: Nullable<Promise<ClaudeAgentSdkModule>> = null

/** 只从已安装且已启用的 Claude Agent 插件加载 SDK。 */
export async function loadClaudeAgentSdk(): Promise<ClaudeAgentSdkModule> {
  const runtime = claudeAgentPluginResolver.resolve()
  if (!runtime) {
    loadedEntry = null
    loadedModule = null
    throw new AppError('UNAVAILABLE', 'Claude Agent 插件尚未安装或未启用')
  }
  if (loadedModule && loadedEntry === runtime.moduleEntry) return loadedModule

  loadedEntry = runtime.moduleEntry
  loadedModule = import(pathToFileURL(runtime.moduleEntry).href) as Promise<ClaudeAgentSdkModule>
  return loadedModule
}
