import { ConfigKey, IpcChannel, type IpcRequestChannel } from '@velaros/ipc'
import { z } from 'zod'

import { BrowserSearchEngineIds } from '@velaros-ai/velaros/browser/contracts'

import { LooseRecordSchema, tuple } from '../../adapters/ipc/schemaPrimitives'
import type { IpcRequestArgsSchema } from '../../adapters/ipc/types'

const PersistedProviderScriptManifestSchema = z.object({
  id: z.string().trim(),
  label: z.string().trim(),
  description: z.string().default(''),
  defaultBaseURL: z.string().default(''),
  defaultApiKey: z.string().default(''),
  apiKeyOptional: z.boolean().default(false),
  baseURLConfigurable: z.boolean().default(false),
  enabledByDefault: z.boolean().default(true),
  defaultModel: z.string().default(''),
  models: z.array(
    z.object({
      id: z.string().trim(),
      label: z.string().trim(),
      contextWindow: z.number().int().positive().optional(),
      available: z.boolean().optional(),
      minPlan: z.string().trim().optional(),
    })
  ),
  embeddingModel: z.string().trim().optional(),
  embeddingModelLocked: z.boolean().optional(),
  inlineCompletionModel: z.string().trim().optional(),
})

const PersistedProviderRuntimeConfigSchema = z.object({
  provider: z.string().trim(),
  enabled: z.boolean().default(true),
  apiKey: z.string().default(''),
  baseURL: z.string().default(''),
  defaultModel: z.string().default(''),
  providerScript: PersistedProviderScriptManifestSchema.nullable().optional(),
  openaiExplicitCacheBreakpoints: z.boolean().optional(),
})

/** OpenRouter 路由配置。 */
const PersistedOpenRouterRoutingConfigSchema = z.object({
  useFreeModelsForDebug: z.boolean().default(false),
})

/** 后台辅助任务模型配置。 */
const PersistedAuxiliaryModelConfigSchema = z.object({
  provider: z.string().trim().optional(),
  model: z.string().default(''),
  enabled: z.boolean().optional(),
})

/** 高级运行时控制。 */
const PersistedAdvancedRuntimeConfigSchema = z
  .object({
    toolProtocol: z.enum(['auto', 'tools', 'text']).optional(),
    completionPolicy: z.enum(['standard', 'model-review']).optional(),
    productAnalyticsEnabled: z.boolean().optional(),
    productAnalyticsNoticeRequired: z.boolean().optional(),
    productAnalyticsNoticeResolved: z.boolean().optional(),
    productAnalyticsConsentDecision: z.enum(['unresolved', 'allowed', 'declined']).optional(),
    productAnalyticsConsentReceiptRecorded: z.boolean().optional(),
    systemNotificationsEnabled: z.boolean().optional(),
    systemNotificationsPermissionStatus: z.enum(['granted', 'denied', 'unknown']).optional(),
    permissionConfirmationMode: z
      .enum(['standard-open', 'never-ask'])
      .catch('standard-open')
      .optional(),
  })
  .partial()

/** 记忆树无界面第一版运行配置。 */
const PersistedMemoryConfigSchema = z
  .object({
    enabled: z.boolean().optional(),
  })
  .partial()

/**
 * 浏览器默认行为配置。
 *
 * 两个闭集从 `@velaros-ai/velaros/browser/contracts` 取——加一个搜索引擎只改浏览器包一处，
 * 持久层不再各写一份字面量（类型对齐了但校验没对齐，等于没对齐）。
 */
const PersistedBrowserConfigSchema = z
  .object({
    searchEngine: z.enum(BrowserSearchEngineIds).optional(),
    previewWindowEnabled: z.boolean().optional(),
  })
  .partial()

/** 聊天配置持久化 schema。 */
const PersistedChatConfigSchema = z.object({
  provider: z.string().trim().optional(),
  apiKey: z.string().default(''),
  baseURL: z.string().default(''),
  model: z.string().default(''),
})

/** 系统配置持久化 schema；未知字段由归一化器过滤。 */
const PersistedSystemConfigSchema = z.looseObject({
  providerRuntimeConfigs: z.array(PersistedProviderRuntimeConfigSchema).optional(),
  openRouter: PersistedOpenRouterRoutingConfigSchema.optional(),
  auxiliaryModels: z.record(z.string(), PersistedAuxiliaryModelConfigSchema).optional(),
  memory: PersistedMemoryConfigSchema.optional(),
  advancedRuntime: PersistedAdvancedRuntimeConfigSchema.optional(),
})

/** 完整 settings 文件 schema；已经没有的配置域（如旧版的 `project`）由归一化器丢掉。 */
export const PersistedConfigStoreSchema = z.looseObject({
  chat: PersistedChatConfigSchema.optional(),
  system: PersistedSystemConfigSchema.optional(),
  browser: PersistedBrowserConfigSchema.optional(),
})

const ConfigKeySchema = z.enum([ConfigKey.CHAT, ConfigKey.SYSTEM, ConfigKey.BROWSER])

export const ConfigIpcRequestArgSchemas = {
  [IpcChannel.Config_Set]: tuple([ConfigKeySchema, LooseRecordSchema]),
} satisfies Partial<Record<IpcRequestChannel, IpcRequestArgsSchema>>
