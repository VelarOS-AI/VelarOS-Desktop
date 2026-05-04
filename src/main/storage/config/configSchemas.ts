import { z } from 'zod'
import { SystemDefaultEditorDefinitions } from '@shared/constants/defaultEditor'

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

export const PersistedProviderRuntimeConfigSchema = z.object({
  provider: z.string().trim(),
  enabled: z.boolean().default(true),
  apiKey: z.string().default(''),
  baseURL: z.string().default(''),
  defaultModel: z.string().default(''),
})

export const PersistedOpenRouterRoutingConfigSchema = z.object({
  useFreeModelsForDebug: z.boolean().default(false),
})

export const PersistedMemoryEmbeddingConfigSchema = z.object({
  provider: z.string().trim().optional(),
  model: z.string().default(''),
})

export const PersistedPromptSegmentOverrideSchema = z.object({
  id: z.string().trim(),
  enabled: z.boolean().default(true),
  reason: z.string().trim().nullable().optional(),
  updatedAt: z.number().int().nonnegative().optional(),
})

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

export const PersistedTeamWorkerModelConfigSchema = z.object({
  provider: z.string().trim().optional(),
  model: z.string().default(''),
  allowedModels: z.array(z.string().trim()).optional(),
  maxSteps: z.number().int().positive().optional(),
})

export const PersistedChatConfigSchema = z.object({
  provider: z.string().trim().optional(),
  apiKey: z.string().default(''),
  baseURL: z.string().default(''),
  model: z.string().default(''),
  systemPromptAppend: z.string().default(''),
})

export const PersistedSystemConfigSchema = z
  .object({
    agentExperienceMode: z.enum(['team-agent', 'direct-model']).optional(),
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
  })
  .passthrough()

export const PersistedConfigStoreSchema = z
  .object({
    chat: PersistedChatConfigSchema.optional(),
    system: PersistedSystemConfigSchema.optional(),
  })
  .passthrough()

export type PersistedConfigStoreInput = z.infer<typeof PersistedConfigStoreSchema>
export type PersistedRoleProfileInput = z.infer<typeof PersistedRoleProfileSchema>
