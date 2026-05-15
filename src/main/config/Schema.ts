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

/** 记忆策略配置。 */
export const PersistedMemoryConfigSchema = z.object({
  autoMemoryEnabled: z.boolean().default(true),
})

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

/** 团队模式单个 worker 的模型配置。 */
export const PersistedTeamWorkerModelConfigSchema = z.object({
  provider: z.string().trim().optional(),
  model: z.string().default(''),
  allowedModels: z.array(z.string().trim()).optional(),
  maxSteps: z.number().int().positive().optional(),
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
 * loose 允许旧版本/未来版本字段留在文件里，真正使用时由 ConfigNormalizer 过滤。
 */
export const PersistedSystemConfigSchema = z
  .object({
    agentExperienceMode: z.string().trim().optional(),
    teamStrategy: z.enum(['fast', 'balanced', 'deep']).optional(),
    autoVerificationMode: z.enum(['off', 'remind', 'quick', 'standard']).optional(),
    defaultEditor: z
      .enum(
        SystemDefaultEditorDefinitions.map((definition) => definition.id) as [string, ...string[]]
      )
      .optional(),
    maxSteps: z.number().int().positive().optional(),
    teamModelMatrix: z
      .object({
        fast: z.record(z.string(), PersistedTeamWorkerModelConfigSchema).optional(),
        balanced: z.record(z.string(), PersistedTeamWorkerModelConfigSchema).optional(),
        deep: z.record(z.string(), PersistedTeamWorkerModelConfigSchema).optional(),
      })
      .optional(),
    disabledToolNames: z.array(z.string()).optional(),
    permissions: z
      .object({
        allowFullAccess: z.boolean().optional(),
        allowShellEnvironmentRefresh: z.boolean().optional(),
        allowBackgroundCommandStart: z.boolean().optional(),
      })
      .partial()
      .optional(),
    projectDiscovery: z
      .object({
        scanRoots: z.array(z.string().trim()).optional(),
        maxDepth: z.number().int().min(0).max(12).optional(),
        excludeNames: z.array(z.string().trim()).optional(),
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
    memory: PersistedMemoryConfigSchema.optional(),
  })
  .loose()

/** 完整 settings 文件 schema。 */
export const PersistedConfigStoreSchema = z
  .object({
    chat: PersistedChatConfigSchema.optional(),
    system: PersistedSystemConfigSchema.optional(),
  })
  .loose()

export type PersistedConfigStoreInput = z.infer<typeof PersistedConfigStoreSchema>
export type PersistedRoleProfileInput = z.infer<typeof PersistedRoleProfileSchema>
