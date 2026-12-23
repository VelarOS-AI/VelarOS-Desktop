import { ConfigKey, IpcChannel, type IpcRequestChannel } from '@velaros/ipc'
import { z } from 'zod'

import { BrowserSearchEngineIds } from '@velaros-ai/capabilities/browser/contracts'

import { EmptyArgsSchema, LooseRecordSchema, tuple } from '../../adapters/ipc/schemaPrimitives'
import type { IpcRequestArgsSchema } from '../../adapters/ipc/types'

import { WebSearchSettingsUpdateSchema } from './WebSearchSettingsRules'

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
  displayName: z.string().trim().optional(),
  provider: z.string().trim(),
  enabled: z.boolean().default(true),
  apiKey: z.string().default(''),
  baseURL: z.string().default(''),
  defaultModel: z.string().default(''),
  providerScript: PersistedProviderScriptManifestSchema.nullable().optional(),
})

/** OpenRouter 路由配置。 */
const PersistedOpenRouterRoutingConfigSchema = z.object({
  useFreeModelsForDebug: z.boolean().default(false),
})

/** 后台辅助任务模型配置。 */
const PersistedAuxiliaryModelConfigSchema = z.object({
  automaticMemory: z.boolean().optional(),
  provider: z.string().trim().optional(),
  model: z.string().default(''),
  enabled: z.boolean().optional(),
})

/** 高级运行时控制。 */
const PersistedAdvancedRuntimeConfigSchema = z.object({
  toolProtocol: z.enum(['auto', 'tools', 'text']).optional(),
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

/** 记忆提供方是显式系统配置，失效时不自动选择另一提供方。 */
const PersistedMemoryConfigSchema = z.object({
  enabled: z.boolean().optional(),
  provider: z.enum(['local', 'mem0']).optional(),
  userProvider: z.enum(['local', 'mem0']).optional(),
  mem0: z.object({ apiKey: z.string().default('') }).optional(),
})

/** 浏览器偏好；搜索引擎枚举与浏览器包共用当前合同。 */
const PersistedBrowserConfigSchema = z.object({
  searchEngine: z.enum(BrowserSearchEngineIds).optional(),
})

/** 聊天配置持久化 schema。 */
const PersistedChatConfigSchema = z.object({
  provider: z.string().trim().optional(),
  model: z.string().default(''),
})

/** 系统配置持久化 schema；未知字段由归一化器过滤。 */
const PersistedSystemConfigSchema = z.looseObject({
  providerRuntimeConfigs: z.array(PersistedProviderRuntimeConfigSchema).optional(),
  openRouter: PersistedOpenRouterRoutingConfigSchema.optional(),
  auxiliaryModel: PersistedAuxiliaryModelConfigSchema.optional(),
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
  [IpcChannel.Config_Set]: tuple([
    ConfigKeySchema,
    LooseRecordSchema,
    LooseRecordSchema.optional(),
  ]),
  [IpcChannel.Config_RevealFile]: EmptyArgsSchema,
  [IpcChannel.Config_GetWebSearchSettings]: EmptyArgsSchema,
  [IpcChannel.Config_UpdateWebSearchSettings]: tuple([WebSearchSettingsUpdateSchema]),
} satisfies Partial<Record<IpcRequestChannel, IpcRequestArgsSchema>>
