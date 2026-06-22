import { z } from 'zod'

import { SystemDefaultEditorDefinitions } from '@shared/constants/defaultEditor'

/** 持久化 role profile 的宽松 schema。 */
export const PersistedRoleProfileSchema = z.object({
  id: z.string().trim(),
  label: z.string().trim(),
  description: z.string().trim().default(''),
  systemPrompt: z.string().trim(),
  skillMarkdown: z.string().trim().default(''),
  toolNames: z.array(z.string().trim()).default([]),
  workspacePolicy: z.enum(['ignore', 'prefer', 'require']).default('ignore'),
  allowedNextRoles: z.array(z.string().trim()).optional(),
})

/** 持久化 provider runtime 配置。 */
export const PersistedProviderAdapterConfigSchema = z.object({
  kind: z.literal('js').default('js'),
  providerId: z.string().trim().default(''),
  filename: z.string().default(''),
  source: z.string().default(''),
})

export const PersistedProviderRuntimeConfigSchema = z.object({
  provider: z.string().trim(),
  enabled: z.boolean().default(true),
  apiKey: z.string().default(''),
  baseURL: z.string().default(''),
  defaultModel: z.string().default(''),
  adapter: PersistedProviderAdapterConfigSchema.nullable().optional(),
})

/** OpenRouter 路由配置。 */
export const PersistedOpenRouterRoutingConfigSchema = z.object({
  useFreeModelsForDebug: z.boolean().default(false),
})

/** 记忆向量模型配置。 */
export const PersistedMemoryEmbeddingConfigSchema = z.object({
  provider: z.string().trim().optional(),
  model: z.string().default(''),
})

/** 上下文语义压缩摘要模型配置。 */
export const PersistedContextSummarizerConfigSchema = z.object({
  provider: z.string().trim().optional(),
  model: z.string().default(''),
})

/** 后台辅助任务模型配置。 */
export const PersistedAuxiliaryModelConfigSchema = z.object({
  provider: z.string().trim().optional(),
  model: z.string().default(''),
})

/** 高级运行时控制。 */
export const PersistedAdvancedRuntimeConfigSchema = z
  .object({
    runProfileOverride: z.enum(['auto', 'tiny', 'compact', 'balanced', 'expanded']).optional(),
    autoMemoryEnabled: z.boolean().optional(),
    workspaceSandboxEnabled: z.boolean().optional(),
    contextAttentionRouterEnabled: z.boolean().optional(),
    contextAttentionRouterMode: z.enum(['off', 'shadow', 'guarded', 'active']).optional(),
    permissionConfirmationMode: z.enum(['standard-open', 'never-ask', 'ask-every-time']).optional(),
    /** 旧版 boolean，仅用于 ConfigNormalizer 迁移历史持久化配置。 */
    cautiousPermissionMode: z.boolean().optional(),
  })
  .partial()

/** 浏览器默认行为配置。 */
export const PersistedBrowserConfigSchema = z
  .object({
    searchEngine: z.enum(['google', 'bing']).optional(),
    automationMode: z.enum(['webview', 'external']).optional(),
  })
  .partial()

/** 电脑安全防护配置。 */
export const PersistedSystemSafetyConfigSchema = z
  .object({
    enabled: z.boolean().optional(),
    mode: z.enum(['observe', 'protective']).optional(),
    sampleIntervalMs: z.number().int().positive().optional(),
    cpuUsageWarnPercent: z.number().min(0).max(100).optional(),
    cpuUsageCriticalPercent: z.number().min(0).max(100).optional(),
    memoryUsageWarnPercent: z.number().min(0).max(100).optional(),
    memoryUsageCriticalPercent: z.number().min(0).max(100).optional(),
    swapUsageWarnPercent: z.number().min(0).max(100).optional(),
    swapUsageCriticalPercent: z.number().min(0).max(100).optional(),
    loadWarnPercent: z.number().min(0).optional(),
    loadCriticalPercent: z.number().min(0).optional(),
    velarosProcessMemoryWarnBytes: z.number().int().positive().optional(),
    velarosProcessMemoryCriticalBytes: z.number().int().positive().optional(),
    modelDiagnosisEnabled: z.boolean().optional(),
  })
  .partial()

/** 提示词段启用状态覆盖。 */
export const PersistedPromptSegmentOverrideSchema = z.object({
  id: z.string().trim(),
  enabled: z.boolean().default(true),
  reason: z.string().trim().nullable().optional(),
  updatedAt: z.number().int().nonnegative().optional(),
})

/** 全局技能持久化条目。 */
export const PersistedAgentSkillConfigSchema = z.object({
  id: z.string().trim().optional(),
  label: z.string().trim().default(''),
  description: z.string().trim().default(''),
  enabled: z.boolean().default(true),
  roleIds: z.array(z.string().trim()).default([]),
  priority: z.number().int().optional(),
  markdown: z.string().trim().default(''),
  updatedAt: z.number().int().nonnegative().optional(),
})

/** 子 Agent worker 的模型配置。 */
export const PersistedTeamWorkerModelConfigSchema = z.object({
  provider: z.string().trim().optional(),
  model: z.string().default(''),
  allowedModels: z.array(z.string().trim()).optional(),
})

/** 聊天配置持久化 schema。 */
export const PersistedChatConfigSchema = z.object({
  provider: z.string().trim().optional(),
  apiKey: z.string().default(''),
  baseURL: z.string().default(''),
  model: z.string().default(''),
  systemPromptAppend: z.string().default(''),
})

/**
 * 系统配置持久化 schema。
 *
 * looseObject 允许旧版本/未来版本字段留在文件里，真正使用时由 ConfigNormalizer 过滤。
 */
export const PersistedSystemConfigSchema = z.looseObject({
  thinkingDepth: z.enum(['fast', 'balanced', 'deep']).optional(),
  reasoningLanguage: z.enum(['auto', 'zh', 'en']).optional(),
  autoTranslateThinking: z.boolean().optional(),
  autoVerificationMode: z.enum(['off', 'remind', 'quick', 'standard']).optional(),
  defaultEditor: z
    .enum(
      SystemDefaultEditorDefinitions.map((definition) => definition.id) as [string, ...string[]]
    )
    .optional(),
  teamModelMatrix: z
    .object({
      fast: z.record(z.string(), PersistedTeamWorkerModelConfigSchema).optional(),
      balanced: z.record(z.string(), PersistedTeamWorkerModelConfigSchema).optional(),
      deep: z.record(z.string(), PersistedTeamWorkerModelConfigSchema).optional(),
    })
    .optional(),
  disabledToolNames: z.array(z.string()).optional(),
  projectDiscovery: z
    .object({
      scanRoots: z.array(z.string().trim()).optional(),
      maxDepth: z.number().int().min(0).max(12).optional(),
      excludeNames: z.array(z.string().trim()).optional(),
    })
    .partial()
    .optional(),
  git: z
    .object({
      githubToken: z.string().optional(),
      privateKeyPath: z.string().optional(),
      sshKeyPath: z.string().optional(),
    })
    .partial()
    .optional(),
  skills: z
    .object({
      entries: z.array(PersistedAgentSkillConfigSchema).optional(),
    })
    .partial()
    .optional(),
  prompt: z
    .object({
      segmentOverrides: z.array(PersistedPromptSegmentOverrideSchema).optional(),
    })
    .partial()
    .optional(),
  providerRuntimeConfigs: z.array(PersistedProviderRuntimeConfigSchema).optional(),
  openRouter: PersistedOpenRouterRoutingConfigSchema.optional(),
  memoryEmbedding: PersistedMemoryEmbeddingConfigSchema.optional(),
  contextSummarizer: PersistedContextSummarizerConfigSchema.optional(),
  auxiliaryModels: z.record(z.string(), PersistedAuxiliaryModelConfigSchema).optional(),
  browser: PersistedBrowserConfigSchema.optional(),
  systemSafety: PersistedSystemSafetyConfigSchema.optional(),
  advancedRuntime: PersistedAdvancedRuntimeConfigSchema.optional(),
})

/** 完整 settings 文件 schema。 */
export const PersistedConfigStoreSchema = z.looseObject({
  chat: PersistedChatConfigSchema.optional(),
  system: PersistedSystemConfigSchema.optional(),
})

export type PersistedConfigStoreInput = z.infer<typeof PersistedConfigStoreSchema>
export type PersistedRoleProfileInput = z.infer<typeof PersistedRoleProfileSchema>
